"""One offline app for the kitchen, list and returns, including existing deep links."""
import json
from pathlib import Path
from subprocess import run
import sys
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
DEMO = ROOT.parent / 'demo'
LANGUAGES = json.loads((ROOT / 'src/languages.json').read_text())


def build(output):
    run(['node', str(DEMO / 'build.mjs')], check=True)
    # Keep the standalone bundle's exact inline JS, CSS and policy hashes.
    html = (DEMO / 'dist/index.html').read_text().replace(
        'data-start="shopping"', 'data-start="kitchen"'
    ).replace('<!--beta-->', '<a id="beta" rel="noreferrer noopener" href="https://butler.vvtao.app/"></a>')
    assert 'butler.demo.v1' in html and 'data-start="kitchen"' in html
    with ZipFile(output, 'w', ZIP_DEFLATED) as dest:
        dest.writestr('index.html', html)
        dest.writestr('shopping/index.html', html)
        dest.writestr('return-radar/index.html', html)
        for language in LANGUAGES:
            if language != 'en':
                dest.writestr(f'try/{language}/index.html', html)
        dest.write(DEMO / 'dist/_headers', '_headers')
        dest.writestr('_redirects', '/try/en/ / 301\n/try/en / 301\n')
    with ZipFile(output) as check:
        assert len(check.namelist()) == len(LANGUAGES) + 4
        assert check.testzip() is None


if __name__ == '__main__':
    build(sys.argv[1])
