"""LP Room 로컬 서버 — web/ 폴더를 띄워요. start.sh / start.bat 가 실행해요.

python -m http.server 와 같지만, 브라우저가 예전 파일(특히 style.css)을 캐시해 두고
새 버전과 섞어 쓰지 않도록 매번 바뀌었는지 확인하게 해요(Cache-Control: no-cache).
사용: python3 serve.py [PORT] [HOST]
"""
import functools
import http.server
import os
import sys


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8770
    host = sys.argv[2] if len(sys.argv) > 2 else '127.0.0.1'
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'web')
    handler = functools.partial(Handler, directory=root)
    with http.server.ThreadingHTTPServer((host, port), handler) as httpd:
        print(f'Serving LP Room on {host} port {port} ...', flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
