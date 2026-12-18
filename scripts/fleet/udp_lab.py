"""Loopback-only control for delayed acknowledgements. No game protocol or traffic."""
import json
import socket
import struct
import time


def trial(buffer_size, pause, hold, count=512):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as tx, socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as rx:
        for sock in (tx, rx):
            sock.bind(("127.0.0.1", 0))
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, buffer_size)
            sock.settimeout(0.05)
        tx.connect(rx.getsockname())
        rx.connect(tx.getsockname())
        sent, latency, pending = {}, [], []

        def reply():
            for reply_id in pending:
                rx.send(reply_id)
                key = tx.recv(8)
                latency.append(time.monotonic() - sent[key])
            pending.clear()

        def drain():
            while True:
                try:
                    pending.append(rx.recv(1024)[:8])
                except socket.timeout:
                    break

        for seq in range(count):
            key = struct.pack("!Q", seq)
            sent[key] = time.monotonic()
            tx.send(key + bytes(504))
            if not pause:
                pending.append(rx.recv(1024)[:8])
                if not hold:
                    reply()
        if pause:
            drain()
        if hold:
            time.sleep(0.12)
        reply()
        return dict(requested_bytes=buffer_size, effective_bytes=rx.getsockopt(
            socket.SOL_SOCKET, socket.SO_RCVBUF), mode="paused reader" if pause else
            "held replies" if hold else "control", sent=count, missing=count-len(latency),
            over_100ms=sum(delay > 0.1 for delay in latency),
            max_ms=round(1000*max(latency, default=0), 2))


if __name__ == "__main__":
    for size in (32768, 4194304, 16777216):
        for pause, hold in ((False, False), (True, False), (False, True)):
            print(json.dumps(trial(size, pause, hold)))
