"""Optional: compress the real image files in a local copy of your website.
Install Pillow: python -m pip install Pillow
Run: python optimize-portfolio-images.py index-portfolio-fast.html
Output: index-portfolio-compressed.html + optimized-images/ beside the input.
Original HTML and image files are not overwritten. Missing images are reported.
"""
from pathlib import Path
from urllib.parse import unquote, urlsplit
import argparse
import hashlib
import re
from PIL import Image, ImageOps

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('html', type=Path)
args = parser.parse_args()
source = args.html.resolve()
html = source.read_text(encoding='utf-8')
root = source.parent
outdir = root / 'optimized-images'
outdir.mkdir(exist_ok=True)
# The portfolio uses relative image URLs, both in HTML and in CSS.
refs = set(re.findall(r'<img\b[^>]*?\bsrc=["\']([^"\']+)["\']', html, re.I))
refs.update(m.strip(' \t\"\'') for m in re.findall(r'url\(([^)]+)\)', html, re.I))
image_suffixes = {'.png', '.jpg', '.jpeg', '.webp'}
replacements = {}
missing = []
old_bytes = new_bytes = 0
for ref in sorted(refs):
    parts = urlsplit(ref)
    if parts.scheme or parts.netloc or ref.startswith(('/', '#')) or parts.query or parts.fragment:
        continue
    path = (root / unquote(parts.path)).resolve()
    if root not in path.parents or path.suffix.lower() not in image_suffixes:
        continue
    if not path.is_file():
        missing.append(ref)
        continue
    try:
        with Image.open(path) as original:
            if getattr(original, 'is_animated', False):
                continue
            im = ImageOps.exif_transpose(original)
            name = path.name.lower()
            if name.startswith('chatgpt image'):
                max_size, quality = 1800, 86
            elif name.startswith('background'):
                max_size, quality = 1600, 80
            elif name == 'profile1.png':
                max_size, quality = 1000, 85
            elif name.startswith(('754247931', '756524102')):
                max_size, quality = 520, 87
            elif name in {'images.png','javascript-logo.png','wordpress_blue_logo.svg.webp','lovable_logo_2025_icon-s1280.png','figma-logo.svg.webp','html5_logo_and_wordmark.svg.webp','css3_logo_and_wordmark.svg.webp','claude-logo-png_seeklogo-554534.png','360_f_229953897_lsgbweh eru7dswz23clsfmuzjf j9kz6v.jpg'.replace(' ','')}:
                max_size, quality = 240, 85
            else:
                max_size, quality = 1600, 86
            im.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
            im = im.convert('RGBA' if 'A' in im.getbands() or 'transparency' in im.info else 'RGB')
            slug = re.sub(r'[^a-z0-9_-]+', '-', path.stem.lower()).strip('-')[:65]
            digest = hashlib.sha256(path.read_bytes()).hexdigest()[:12]
            dest = outdir / f'{slug}-{digest}.webp'
            im.save(dest, 'WEBP', quality=quality, method=6)
        old, new = path.stat().st_size, dest.stat().st_size
        if new >= old:
            dest.unlink(missing_ok=True)
            continue
        replacements[ref] = dest.relative_to(root).as_posix()
        old_bytes += old
        new_bytes += new
        print(f'{ref}: {old/1024:.0f} KB -> {new/1024:.0f} KB')
    except (OSError, ValueError) as exc:
        print(f'Kept original {ref}: {exc}')
# Rewrite exact image attributes and CSS references, including the hero preload.
# Do not rewrite external project links, the social preview URL, or the inline CV.
def rewrite_tag(match):
    tag = match.group(0)
    if tag.lower().startswith('<link') and not re.search(r'\bas=["\']image["\']', tag, re.I):
        return tag
    return re.sub(r'(\b(?:src|href)\s*=\s*)(["\'])(.*?)\2', lambda m:m[1]+m[2]+replacements.get(m[3],m[3])+m[2], tag, flags=re.I)
html = re.sub(r'<(?:img|link)\b[^>]*>', rewrite_tag, html, flags=re.I)
def rewrite_css(m):
    original = m[1].strip(' \t\"\'')
    return 'url("'+replacements[original]+'")' if original in replacements else m[0]
html = re.sub(r'url\(([^)]+)\)', rewrite_css, html, flags=re.I)
output = root / 'index-portfolio-compressed.html'
if output == source:
    raise SystemExit('Choose the original input HTML, not the generated compressed HTML.')
output.write_text(html, encoding='utf-8')
print(f'\nCreated {output.name}; {len(replacements)} images reduced by {(old_bytes-new_bytes)/1024:.0f} KB total.')
if missing:
    print('Missing assets (original paths retained):\n  '+'\n  '.join(missing))
print('Review the compressed images, then deploy the generated HTML as index.html together with optimized-images/ and the original site assets.')
