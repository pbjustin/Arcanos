"""After a lost connection one fact decides the advice: can the backend have received the question?

Real loopback sockets, TLS and a proxy, so the exceptions are those of the installed libraries.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import ipaddress
import json
import socket
import ssl
import struct
import sys
import threading

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
import pytest
import requests
from urllib3.exceptions import ConnectTimeoutError, MaxRetryError, NewConnectionError, ProxyError, SSLError

from arcanos.backend_client import BackendApiClient
from arcanos.cli.conversation_failures import describe_failure

QUESTION = "Which question did the backend receive?"
MAY_BE_ACCEPTED = "The question may already have been accepted, so asking again can generate a second answer."
NOT_SENT = "No connection to ARCANOS Core could be made, so the question was not sent."


@pytest.fixture(scope="module")
def certificate(tmp_path_factory):
    """Issue a certificate for loopback that lives only as long as this run."""
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "loopback test server")])
    now = datetime.now(timezone.utc)
    issued = (
        x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
        .serial_number(x509.random_serial_number()).not_valid_before(now - timedelta(minutes=5)).not_valid_after(now + timedelta(hours=1))
        .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]), critical=False)
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
        .sign(key, hashes.SHA256())
    )
    folder = tmp_path_factory.mktemp("tls")
    (folder / "cert.pem").write_bytes(issued.public_bytes(serialization.Encoding.PEM))
    (folder / "key.pem").write_bytes(key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption(),
    ))
    return folder


@pytest.fixture
def server(monkeypatch, certificate):
    """Serve one behaviour on loopback. `received` holds every request body that arrived complete."""
    for name in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE"):
        monkeypatch.delenv(name, raising=False)
    for name in ("NO_PROXY", "no_proxy"):
        monkeypatch.setenv(name, "*")
    listener = socket.create_server(("127.0.0.1", 0))
    listener.settimeout(0.1)  # Closing the socket does not wake a waiting accept() on Linux.
    received, connections, threads, stopping = [], [], [], threading.Event()

    def start(behaviour):
        def accept():
            while not stopping.is_set():
                try:
                    connection, _ = listener.accept()
                except TimeoutError:
                    continue
                connections.append(connection)
                try:
                    behaviour(connection, received)
                except OSError:
                    pass  # The client gave up first, which some of these cases are about.
                finally:
                    connection.close()

        threads.append(threading.Thread(target=accept, daemon=True))
        threads[-1].start()
        return listener.getsockname()[1]

    start.received, start.connections = received, connections
    yield start
    stopping.set()
    for thread in threads:
        thread.join(timeout=5)
        assert not thread.is_alive()
    listener.close()


def read_request(stream):
    """Read one whole HTTP request and return its JSON body."""
    data = b""
    while b"\r\n\r\n" not in data:
        data += stream.recv(65536) or pytest.fail("The client closed before it sent its headers.")
    head, body = data.split(b"\r\n\r\n", 1)
    length = next(int(line.split(b":")[1]) for line in head.split(b"\r\n") if line.lower().startswith(b"content-length"))
    while len(body) < length:
        body += stream.recv(65536)
    return json.loads(body)


def tls(certificate, connection):
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(certificate / "cert.pem", certificate / "key.pem")
    return context.wrap_socket(connection, server_side=True)


def breaks_tls_after_the_question(certificate):
    def behave(connection, received):
        raw = connection.dup()
        received.append(read_request(tls(certificate, connection)))
        raw.sendall(b"\x17\x03\x03\x00\x20" + bytes(32))  # A record that no key of this session can have made.
        raw.close()
    return behave


def drops_tls_after_the_question(certificate):
    def behave(connection, received):
        received.append(read_request(tls(certificate, connection)))
    return behave


def resets_after_the_question(_certificate):
    def behave(connection, received):
        received.append(read_request(connection))
        connection.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("hh" if sys.platform == "win32" else "ii", 1, 0))
    return behave


def cuts_its_reply_short(_certificate):
    def behave(connection, received):
        received.append(read_request(connection))
        connection.sendall(b'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 5000\r\n\r\n{"ok":true,"result":"The fir')
    return behave


def ask(port, *, secure, monkeypatch=None, trusted=None):
    """Send one real question and return the state that the console would report."""
    if trusted is not None:
        monkeypatch.setenv("REQUESTS_CA_BUNDLE", str(trusted / "cert.pem"))
    client = BackendApiClient(f"{'https' if secure else 'http'}://127.0.0.1:{port}", lambda: "synthetic-writing-credential", timeout_seconds=5)
    response = client.request_core_conversation([{"role": "user", "content": QUESTION}], job_backed=True)
    assert not response.ok
    return describe_failure(response.error)


@pytest.mark.parametrize(("behaviour", "secure"), [
    (breaks_tls_after_the_question, True), (drops_tls_after_the_question, True),
    (resets_after_the_question, False), (cuts_its_reply_short, False),
])
def test_a_question_that_arrived_is_never_reported_as_unsent(server, certificate, monkeypatch, behaviour, secure):
    """A TLS failure looks the same before and after the request, and the job may already be running."""
    failure = ask(server(behaviour(certificate)), secure=secure, monkeypatch=monkeypatch, trusted=certificate)
    assert [body["prompt"] for body in server.received] == [QUESTION]
    assert (failure.state, failure.guidance, failure.outcome_unknown) == ("backend_unavailable", MAY_BE_ACCEPTED, True)
    assert failure.request_id.startswith("daemon-") and "request daemon-" in failure.reference
    assert len(server.connections) == 1  # Nothing sends the question again.


def test_a_refused_certificate_keeps_the_question_on_this_computer(server, certificate):
    """The check ends the handshake, and a request can only follow a finished one."""
    failure = ask(server(drops_tls_after_the_question(certificate)), secure=True)  # Nothing here trusts this certificate.
    assert server.received == [] and (failure.explanation, failure.outcome_unknown) == (NOT_SENT, False)


def test_any_other_tls_failure_before_the_question_is_not_claimed_to_be_safe(server):
    """An https address on a plain port. Its error looks like one that follows a question, so nothing is promised."""
    def answers_in_plain_text(connection, _received):
        connection.recv(65536)
        connection.sendall(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n")

    failure = ask(server(answers_in_plain_text), secure=True)
    assert failure.guidance == MAY_BE_ACCEPTED and "check BACKEND_URL" in failure.explanation


@pytest.mark.parametrize("status", [500, 502, 503, 504])
def test_a_server_error_without_a_known_refusal_may_follow_acceptance(server, status):
    """A gateway answers for a backend that took too long as well as for one that never saw the question."""
    def behave(connection, received):
        received.append(read_request(connection))
        connection.sendall(f"HTTP/1.1 {status} Gateway\r\nContent-Type: text/html\r\nContent-Length: 11\r\nConnection: close\r\n\r\n<h1>no</h1>".encode())

    failure = ask(server(behave), secure=False)
    assert server.received and failure.status_code == status
    assert (failure.guidance, failure.outcome_unknown) == (MAY_BE_ACCEPTED, True)


def test_a_refused_connection_or_unknown_name_was_never_sent(server, monkeypatch):
    port = server(lambda *_: None)
    unused = socket.create_server(("127.0.0.1", 0))
    closed_port = unused.getsockname()[1]
    unused.close()
    refused = ask(closed_port, secure=False)
    monkeypatch.setattr(socket, "getaddrinfo", lambda *_args, **_kwargs: (_ for _ in ()).throw(socket.gaierror(11001, "getaddrinfo failed")))
    unknown = ask(port, secure=False)
    for failure in (refused, unknown):
        assert (failure.explanation, failure.outcome_unknown) == (NOT_SENT, False)
        assert "then ask again" in failure.guidance
    assert server.received == [] and server.connections == []


def proxy_failure(original):
    """Mirror how urllib3 1.26 and 2 wrap what went wrong on the way to or through a proxy."""
    return requests.exceptions.ProxyError(MaxRetryError(None, "/gpt/arcanos-core", ProxyError("Unable to connect to proxy", original)))


@pytest.mark.parametrize(("original", "sent"), [
    (NewConnectionError(None, "refused"), False), (ConnectTimeoutError(None, "timed out"), False),
    (SSLError(ssl.SSLCertVerificationError(1, "self-signed")), False),
    # urllib3 reports a reply that was lost behind a proxy this way, although the request had arrived.
    (ConnectionResetError("reset"), True), (SSLError(ssl.SSLError(1, "alert")), True),
    (OSError("Tunnel connection failed: 502 Bad Gateway"), True),
])
def test_a_proxy_error_proves_nothing_beyond_its_original_cause(original, sent):
    def fail(*_args, **_options):
        raise proxy_failure(original)

    client = BackendApiClient("https://core.example.test", lambda: "synthetic-writing-credential", request_sender=fail)
    failure = describe_failure(client.request_core_conversation([{"role": "user", "content": QUESTION}]).error)
    assert (failure.outcome_unknown, failure.guidance == MAY_BE_ACCEPTED) == (sent, sent)
