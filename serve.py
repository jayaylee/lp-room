"""LP Room 로컬 서버 — web/ 폴더를 띄워요. start.sh / start.bat 가 실행해요.

python -m http.server 와 같지만, 브라우저가 예전 파일(특히 style.css)을 캐시해 두고
새 버전과 섞어 쓰지 않도록 매번 바뀌었는지 확인하게 해요(Cache-Control: no-cache).
사용: python3 serve.py [PORT] [HOST]
"""
import functools
import http.server
import os
import re
import sys
import urllib.parse
import urllib.request


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def do_GET(self):
        # /yt-feed?list=재생목록ID → 유튜브 공개 재생목록 피드(RSS, 최대 15곡)를 대신 받아 줘요.
        # 브라우저는 유튜브 피드를 직접 읽을 수 없어서(CORS) 여기서 전달만 해요. 아무것도 저장하지 않아요.
        url = urllib.parse.urlsplit(self.path)
        if url.path != '/yt-feed':
            return super().do_GET()
        pl = urllib.parse.parse_qs(url.query).get('list', [''])[0]
        if not re.fullmatch(r'[\w-]{10,64}', pl):
            return self.send_error(400)
        try:
            req = urllib.request.Request('https://www.youtube.com/feeds/videos.xml?playlist_id=' + pl,
                                         headers={'User-Agent': 'LP-Room'})
            with urllib.request.urlopen(req, timeout=8) as r:
                body = r.read(2_000_000)
        except Exception:
            return self.send_error(502)
        self.send_response(200)
        self.send_header('Content-Type', 'application/xml; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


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
