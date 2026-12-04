"""
자이로 비행기 게임 서버

  - HTTP  :8000  → PC 게임 화면 (http://localhost:8000)  ※ localhost라 Web Serial도 동작
  - HTTPS :8443  → 폰 컨트롤러 (https://<핫스팟 IP>:8443/phone)
                   폰 크롬은 보안 연결이 아니면 기울기 센서를 막으므로 HTTPS 사용.
  - 두 포트 모두 0.0.0.0에 바인딩 → 핫스팟 네트워크의 폰에서 접속 가능

인증서 구조 (server/certs/)
  - ca.pem / ca-key.pem : 이 PC 전용 인증기관(CA). 처음 한 번 생성, 폰에 한 번 설치
                          (http://<IP>:8000/ca.crt 에서 내려받기)
                          사설 IP와 localhost용 인증서만 발급할 수 있게 제한(Name Constraints)
  - cert.pem / key.pem  : 서버 인증서. 실행할 때와 IP가 바뀔 때마다 현재 IP로 새로 발급
  → 폰이 CA를 신뢰하므로 경고 없이 정식 보안 연결이 되고, WebSocket(wss)도 차단되지 않음

WebSocket /ws
  - ?role=phone   : 폰이 조종값({"type":"ctrl",...})과 지연 측정용 ping을 보냄
  - ?role=display : 게임 화면이 조종값을 받음. 화면마다 "최신 값 한 칸"만 두고,
                    보내는 중에 새 값이 오면 덮어써서 밀린 값은 버림

실행: python server/server.py
"""
import asyncio
import datetime
import ipaddress
import json
import socket
import ssl
from pathlib import Path

from aiohttp import web, WSMsgType

HTTP_PORT = 8000
HTTPS_PORT = 8443            # 폰이 접속하는 포트 (TLS면 HTTPS 서버로 전달, 일반 HTTP면 https로 이동시킴)
HTTPS_INTERNAL_PORT = 18443  # 실제 HTTPS 서버 (PC 내부에서만 열림)

ROOT = Path(__file__).resolve().parent
GAME_DIR = ROOT.parent / "game"
CERT_DIR = ROOT / "certs"
CA_FILE = CERT_DIR / "ca.pem"
CA_KEY_FILE = CERT_DIR / "ca-key.pem"
CERT_FILE = CERT_DIR / "cert.pem"
KEY_FILE = CERT_DIR / "key.pem"
IP_CHECK_S = 5   # 핫스팟 IP가 바뀌었는지 확인하는 주기 [s]


# ---------------------------------------------------------------------
# 네트워크 주소 찾기 (핫스팟 IP는 연결할 때마다 바뀔 수 있어서 매번 새로 찾음)
# ---------------------------------------------------------------------
def find_ips():
    """PC의 IPv4 주소 목록. 첫 번째가 기본 경로(=핫스팟) 쪽 주소."""
    primary = None
    try:
        # UDP는 connect만 해도 패킷을 보내지 않음. OS가 "이 목적지로 가려면 어느 주소를 쓸지" 정해 줌
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            primary = s.getsockname()[0]
    except OSError:
        pass  # 인터넷이 없는 핫스팟이면 실패할 수 있음 → 아래 목록에서 고름

    ips = []
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except OSError:
        pass

    if primary and not primary.startswith("127."):
        if primary in ips:
            ips.remove(primary)
        ips.insert(0, primary)
    else:
        # 가상 어댑터(WSL/Hyper-V 172.16~31.x, VirtualBox 192.168.56.x)는 뒤로
        def virtual(ip):
            return ip.startswith("192.168.56.") or ipaddress.ip_address(ip) in ipaddress.ip_network("172.16.0.0/12")
        ips.sort(key=virtual)
    return ips


# ---------------------------------------------------------------------
# 인증서: 이 PC 전용 CA (한 번 생성) + 서버 인증서 (현재 IP로 매번 발급)
# ---------------------------------------------------------------------
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID

# CA가 발급할 수 있는 주소 범위. 이 밖의 주소(실제 웹사이트)용 인증서는 폰이 거부함
PERMITTED = [
    x509.DNSName("localhost"),
    x509.IPAddress(ipaddress.ip_network("127.0.0.0/8")),
    x509.IPAddress(ipaddress.ip_network("10.0.0.0/8")),
    x509.IPAddress(ipaddress.ip_network("172.16.0.0/12")),
    x509.IPAddress(ipaddress.ip_network("192.168.0.0/16")),
]


def _write_key(path, key):
    path.write_bytes(key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ))


def ensure_ca():
    """CA 인증서와 키를 읽어 옴. 없으면 새로 만듦 (폰에 설치할 대상)."""
    if CA_FILE.exists() and CA_KEY_FILE.exists():
        ca_cert = x509.load_pem_x509_certificate(CA_FILE.read_bytes())
        ca_key = serialization.load_pem_private_key(CA_KEY_FILE.read_bytes(), password=None)
        return ca_cert, ca_key

    print("이 PC 전용 인증기관(CA)을 새로 만듭니다... (폰에 한 번 설치해야 함)")
    CERT_DIR.mkdir(exist_ok=True)
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, f"Gyro Plane Local CA ({socket.gethostname()})")])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)                      # CA는 자기 자신이 발급자
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=3650))
        # "나는 인증기관이고, 내 밑으로 중간 CA는 없음"
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
        .add_extension(x509.KeyUsage(
            digital_signature=False, content_commitment=False, key_encipherment=False,
            data_encipherment=False, key_agreement=False, key_cert_sign=True, crl_sign=True,
            encipher_only=False, decipher_only=False), critical=True)
        # 안전장치: 사설 IP와 localhost용 인증서만 발급 가능
        .add_extension(x509.NameConstraints(permitted_subtrees=PERMITTED, excluded_subtrees=None), critical=True)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
        .sign(key, hashes.SHA256())
    )
    _write_key(CA_KEY_FILE, key)
    CA_FILE.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    return cert, key


def issue_server_cert(ca_cert, ca_key, ips):
    """현재 IP들이 들어간 서버 인증서를 CA로 서명해서 저장."""
    key = ec.generate_private_key(ec.SECP256R1())
    alt_names = [x509.DNSName("localhost"), x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]
    alt_names += [x509.IPAddress(ipaddress.ip_address(ip)) for ip in ips
                  if ipaddress.ip_address(ip).is_private]   # CA 제한 범위 밖 주소는 넣지 않음
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Gyro Plane Server")]))
        .issuer_name(ca_cert.subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=365))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        # 브라우저는 CN이 아니라 이 목록(SAN)으로 주소가 맞는지 확인함
        .add_extension(x509.SubjectAlternativeName(alt_names), critical=False)
        .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), critical=False)
        .sign(ca_key, hashes.SHA256())
    )
    _write_key(KEY_FILE, key)
    # 서버 인증서 뒤에 CA 인증서를 붙여 보내면(체인) 브라우저가 검증하기 쉬움
    CERT_FILE.write_bytes(cert.public_bytes(serialization.Encoding.PEM) + ca_cert.public_bytes(serialization.Encoding.PEM))


# ---------------------------------------------------------------------
# WebSocket 중계
# ---------------------------------------------------------------------
class Display:
    """게임 화면 하나. 조종값은 최신 하나만 보관(덮어쓰기)."""

    def __init__(self, ws):
        self.ws = ws
        self.latest = None   # 아직 못 보낸 최신 조종값 (문자열)
        self.status = None   # 아직 못 보낸 상태 메시지
        self.wake = asyncio.Event()

    def push_ctrl(self, text):
        self.latest = text   # 이전 값이 아직 안 나갔으면 그냥 버려짐
        self.wake.set()

    def push_status(self, text):
        self.status = text
        self.wake.set()

    async def sender(self):
        # 한 화면에 보내는 일은 이 작업 하나만 함 → 보내는 동안 쌓인 값은 최신 하나로 합쳐짐
        while not self.ws.closed:
            await self.wake.wait()
            self.wake.clear()
            if self.status is not None:
                text, self.status = self.status, None
                await self.ws.send_str(text)
            if self.latest is not None:
                text, self.latest = self.latest, None
                await self.ws.send_str(text)


displays = set()
phone_count = 0


def broadcast_status():
    text = json.dumps({"type": "status", "phones": phone_count})
    for d in displays:
        d.push_status(text)


async def handle_display(ws):
    d = Display(ws)
    displays.add(d)
    d.push_status(json.dumps({"type": "status", "phones": phone_count}))
    task = asyncio.create_task(d.sender())
    try:
        async for _ in ws:   # 화면 쪽에서 오는 메시지는 없음. 연결 유지용
            pass
    finally:
        displays.discard(d)
        task.cancel()


async def handle_phone(ws, peer):
    global phone_count
    phone_count += 1
    print(f"폰 연결: {peer} (현재 {phone_count}대)")
    broadcast_status()
    try:
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                continue
            try:
                data = json.loads(msg.data)
            except ValueError:
                continue
            if not isinstance(data, dict):
                continue
            kind = data.get("type")
            if kind == "ping":
                # 받은 시각을 그대로 돌려주면 폰이 (지금 - 보낸 시각)으로 왕복 지연을 계산
                await ws.send_str(json.dumps({"type": "pong", "t": data.get("t")}))
            elif kind == "ctrl":
                for d in displays:
                    d.push_ctrl(msg.data)   # 다시 인코딩하지 않고 받은 문자열 그대로 전달
    finally:
        phone_count -= 1
        print(f"폰 연결 끊김: {peer} (현재 {phone_count}대)")
        broadcast_status()


async def ws_handler(request):
    # heartbeat: 5초마다 ping, 응답이 없으면 연결을 끊음 → 와이파이가 끊긴 폰을 빨리 정리
    ws = web.WebSocketResponse(heartbeat=5)
    await ws.prepare(request)
    if request.query.get("role") == "display":
        await handle_display(ws)
    else:
        await handle_phone(ws, request.remote)
    return ws


# ---------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------
async def index(request):
    return web.FileResponse(GAME_DIR / "index.html")


async def phone_page(request):
    return web.FileResponse(GAME_DIR / "phone.html")


async def ca_download(request):
    # 폰에 설치할 CA 인증서. 안드로이드 인증서 설치 화면이 읽을 수 있는 DER 형식으로 보냄
    der = x509.load_pem_x509_certificate(CA_FILE.read_bytes()).public_bytes(serialization.Encoding.DER)
    return web.Response(body=der, headers={
        "Content-Type": "application/x-x509-ca-cert",
        "Content-Disposition": 'attachment; filename="gyro-plane-ca.crt"',
    })


async def info(request):
    return web.json_response({
        "ips": find_ips(),
        "httpPort": HTTP_PORT,
        "httpsPort": HTTPS_PORT,
        "phones": phone_count,
    })


def now_str():
    return datetime.datetime.now().strftime("%H:%M:%S")


@web.middleware
async def log_requests(request, handler):
    # 폰 요청이 PC까지 오는지 확인용. 주기적으로 오는 /api/info는 생략
    if request.path != "/api/info":
        scheme = "https" if request.secure else "http"
        print(f"[{now_str()}] 요청: {request.remote} → {scheme} {request.path}", flush=True)
    return await handler(request)


@web.middleware
async def no_cache(request, handler):
    # 코드를 고친 뒤 새로고침하면 바로 반영되도록 캐시 끔
    resp = await handler(request)
    resp.headers["Cache-Control"] = "no-store"
    return resp


def make_app():
    app = web.Application(middlewares=[log_requests, no_cache])
    app.router.add_get("/", index)
    app.router.add_get("/phone", phone_page)
    app.router.add_get("/api/info", info)
    app.router.add_get("/ca.crt", ca_download)
    app.router.add_get("/ws", ws_handler)
    return app


# ---------------------------------------------------------------------
# 8443 앞단: 첫 바이트로 TLS인지 일반 HTTP인지 구분
#   브라우저가 http://IP:8443 으로 접속하면(주소 자동완성 등) 보안 포트에 평문이 들어와
#   응답 없이 끊김 → 크롬이 재시도하다 ERR_TOO_MANY_RETRIES. 이를 https 주소로 이동시켜 해결.
# ---------------------------------------------------------------------
TLS_HANDSHAKE = 0x16   # TLS 레코드의 첫 바이트(핸드셰이크)


async def https_front(reader, writer):
    peer = writer.get_extra_info("peername")
    try:
        first = await asyncio.wait_for(reader.read(4096), 10)
    except (asyncio.TimeoutError, OSError):
        writer.close()
        return
    if not first:
        writer.close()
        return
    if first[0] != TLS_HANDSHAKE:
        await redirect_to_https(first, reader, writer, peer)
        return
    try:
        up_reader, up_writer = await asyncio.open_connection("127.0.0.1", HTTPS_INTERNAL_PORT)
    except OSError:
        writer.close()
        return
    up_writer.write(first)
    # 양방향으로 바이트를 그대로 전달 (WebSocket도 이 위로 흐름)
    await asyncio.gather(pipe(reader, up_writer), pipe(up_reader, writer), return_exceptions=True)


async def pipe(reader, writer):
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    finally:
        writer.close()


async def redirect_to_https(first, reader, writer, peer):
    data = first
    while b"\r\n\r\n" not in data and len(data) < 8192:
        chunk = await reader.read(4096)
        if not chunk:
            break
        data += chunk
    lines = data.split(b"\r\n")
    try:
        path = lines[0].split()[1].decode("latin-1")
    except IndexError:
        path = "/"
    host = next((l.split(b":", 1)[1].strip().decode("latin-1") for l in lines[1:] if l.lower().startswith(b"host:")), "")
    hostname = host.rsplit(":", 1)[0] if host else (find_ips() or ["localhost"])[0]
    location = f"https://{hostname}:{HTTPS_PORT}{path}"
    print(f"[{now_str()}] 일반 HTTP로 보안 포트 접속: {peer[0] if peer else '?'} → {location} 로 이동시킴", flush=True)
    writer.write(f"HTTP/1.1 302 Found\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".encode())
    try:
        await writer.drain()
    finally:
        writer.close()


def quiet_exceptions(loop, context):
    # CA를 아직 설치하지 않은 폰이 접속을 끊을 때 생기는 SSL 오류 등은 정상 상황이라 숨김
    exc = context.get("exception")
    if isinstance(exc, ssl.SSLError):
        # 전체 오류 대신 한 줄만: 폰이 HTTPS 연결 단계에서 왜 끊었는지 확인용
        peer = context.get("transport") and context["transport"].get_extra_info("peername")
        print(f"HTTPS 연결 실패: {peer[0] if peer else '?'} → {exc.reason or exc}", flush=True)
        return
    if isinstance(exc, (ConnectionResetError, ConnectionAbortedError)):
        return
    loop.default_exception_handler(context)


async def main():
    asyncio.get_running_loop().set_exception_handler(quiet_exceptions)
    ca_cert, ca_key = ensure_ca()
    cert_ips = find_ips()
    issue_server_cert(ca_cert, ca_key, cert_ips)
    ssl_ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
    ssl_ctx.load_cert_chain(CERT_FILE, KEY_FILE)
    # HTTPS 연결 시도가 PC까지 오는지 확인용: 브라우저의 첫 TLS 메시지(ClientHello)를 받을 때마다 호출됨
    ssl_ctx.sni_callback = lambda sslobj, name, ctx: print(f"[{now_str()}] HTTPS 연결 시도 감지 (이름: {name})", flush=True)

    # 진단용: 브라우저가 연결을 끊으며 보낸 TLS 경고(이유)를 기록 (CPython 내부 기능)
    def tls_msg(conn, direction, version, content_type, msg_type, data):
        if content_type == ssl._TLSContentType.ALERT:
            who = "브라우저가 보냄" if direction == "read" else "서버가 보냄"
            print(f"[{now_str()}] TLS 경고 ({who}): {msg_type}", flush=True)
    ssl_ctx._msg_callback = tls_msg

    async def watch_ip():
        # 핫스팟을 다시 연결해서 IP가 바뀌면 새 IP로 인증서를 다시 발급.
        # 같은 SSLContext에 다시 로드하면 이후 새 연결부터 새 인증서가 쓰임 (서버 재시작 불필요)
        nonlocal cert_ips
        while True:
            await asyncio.sleep(IP_CHECK_S)
            ips = find_ips()
            if set(ips) != set(cert_ips):
                cert_ips = ips
                issue_server_cert(ca_cert, ca_key, ips)
                ssl_ctx.load_cert_chain(CERT_FILE, KEY_FILE)
                print(f"IP 변경 감지 → 인증서 다시 발급: {', '.join(ips) or '(없음)'}", flush=True)
    asyncio.create_task(watch_ip())

    runner = web.AppRunner(make_app(), access_log=None)
    await runner.setup()
    try:
        await web.TCPSite(runner, "0.0.0.0", HTTP_PORT).start()
        await web.TCPSite(runner, "127.0.0.1", HTTPS_INTERNAL_PORT, ssl_context=ssl_ctx).start()
        front = await asyncio.start_server(https_front, "0.0.0.0", HTTPS_PORT)
    except OSError as e:
        print(f"포트를 열 수 없습니다 ({e}). 이전에 띄운 서버 창이 남아 있으면 닫고 다시 실행하세요.")
        await runner.cleanup()
        return

    ips = find_ips()
    print("=" * 60)
    print(f" PC 게임 화면 : http://localhost:{HTTP_PORT}/")
    if ips:
        print(f" 폰 컨트롤러 : https://{ips[0]}:{HTTPS_PORT}/phone   (게임 화면의 QR코드로도 접속 가능)")
        print(f" CA 인증서   : http://{ips[0]}:{HTTP_PORT}/ca.crt   (폰에 처음 한 번 설치)")
        for ip in ips[1:]:
            print(f"   (다른 주소) https://{ip}:{HTTPS_PORT}/phone")
    else:
        print(" 네트워크 주소를 찾지 못했습니다. 핫스팟에 연결됐는지 확인하세요.")
    print(" 종료: 이 창을 닫거나 Ctrl+C")
    print("=" * 60)
    await asyncio.Event().wait()   # 영원히 대기


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
