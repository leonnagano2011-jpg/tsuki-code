// Design help for web pages. Added to the conversation once, the first time
// the user asks for something visual.

export function wantsDesign(text) {
  return /\b(web ?sites?|web ?pages?|home ?pages?|landing|portfolio|html|css|front-?end|ui|hero section|scroll(ing)? (animation|effect)s?|parallax)\b/i.test(text) || /ホームページ|ウェブサイト|サイト|ランディング|デザイン/.test(text);
}

export const DESIGN_GUIDE = `[Tsuki Code design guide] If this request involves making or restyling a web page, follow this guide. The user's own wishes, and an existing project's style, always come first. Otherwise ignore it.

STEPS for a new page
1. In 2-4 short lines, choose: one specific idea that fits only this subject (a place, material, ritual or tool, not "modern and clean"); colours taken from the subject; a display font with character and a quiet text font (Google Fonts are fine; not Inter, Roboto or Poppins for headlines).
2. Call add_page_kit. It gives you tested layouts and animations. Use its section HTML exactly, and put your own content in it. Don't invent your own grid, hero or scroll code for a new page: that's where pages break.
3. Photos: call find_photos at most 5 times, with words for things you'd see ("barista pouring milk"). Then use save_photo for 5-7 photos. Only use files that save_photo says were saved. Full-screen sections need LARGE photos. Never invent image addresses, and never use placeholders or emoji as pictures. Avoid photos of other companies' brands.
4. Write style.css: a :root block with your colours and fonts, plus a few small touches. Then write index.html in one complete file.
5. Call show_preview. Tsuki Code then checks the page at desktop and phone sizes. If it reports problems, fix those exact things. If an edit fails, rewrite that file with write_file.

CHOOSING SECTIONS
- Use 6-8 sections: one opening, then a varied order. Never use the same layout twice in a row. Use at most one fl-strip and one fl-grow. Use fl-dark or fl-tint on one or two sections for rhythm.
- Products or menus: use fl-list, not cards.

WORDS
- Headlines: 2-6 words, specific to this subject. Sentences: plain and concrete.
- Banned: "Elevate", "Unleash", "Seamless", "Discover the perfect", "More than just", "Where X meets Y", "Crafted with".
- Never make up reviews, customers, awards, numbers, prices, addresses or opening hours. Write a marker like [price] and tell the user. Use web_search and read_web_page when real facts matter.
- In the footer, credit the creators of CC BY photos, with links to the source and licence.

AVOID the usual AI look: purple or blue gradients, rows of matching cards, rounded boxes, glass effects, pill badges, emoji icons, dark overlays with centred text, shadows on everything, letter-spaced headlines.

ALSO: a real <title>, lang on <html>, one h1, alt text on every photo, readable contrast, and links that go somewhere.`;

export const KIT_GUIDE = `HOW TO USE THE PAGE KIT
<head>, in this order (add your Google Fonts link before them):
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>…</title>
<link rel="stylesheet" href="forge-layout.css"><link rel="stylesheet" href="forge-motion.css"><link rel="stylesheet" href="style.css"><script src="forge-motion.js" defer></script>

style.css starts with your own choices:
:root { --paper: #…; --ink: #…; --accent: #…; --tint: #…; --display: "Your Font", serif; --text: "Your Text Font", sans-serif; --display-weight: 500; --display-tracking: -0.03em; }
(paper = background, ink = text. Don't restyle fl- layouts: no new width, grid, position, height or overflow on them.)

SECTIONS (choose one opening, then mix the others)
Nav: <nav class="fl-nav"><a href="#top">Name</a><ul><li><a href="#menu">Menu</a></li></ul></nav>
Opening A, headline overlapping a tall photo: <header class="fl-open-overlap" id="top"><h1><span>Headline</span></h1><div><p>Intro</p></div><figure data-reveal="clip"><img src="images/a.jpg" alt="…"></figure></header>
Opening B, huge headline then a wide photo: <header class="fl-open-stack" id="top"><h1 data-split>Headline</h1><div><p>Intro</p><figure data-parallax-frame><img data-parallax="0.12" src="images/a.jpg" alt="…"></figure></div></header>
Split (add fl-flip to swap sides): <section class="fl-section"><div class="fl-split"><figure data-reveal="clip"><img …></figure><div data-reveal="up"><h2>…</h2><p>…</p></div></div></section>
List for products: <section class="fl-section fl-tint" id="menu"><h2 data-split>…</h2><ul class="fl-list" data-stagger><li data-reveal="up"><h3>Name</h3><p>Description</p><p>[price]</p></li></ul></section>
Sideways strip, 4-6 items: <section class="fl-strip" data-scene><div data-pin><ol><li><figure><img …></figure><h3>…</h3><p>…</p></li></ol></div></section>
Big sentence: <section class="fl-section fl-dark fl-statement"><p data-reveal="up">…</p></section>
Two photos: <section class="fl-section"><div class="fl-duo"><figure data-reveal="up"><div><img …></div><figcaption>…</figcaption></figure><figure data-reveal="up"><div><img …></div><figcaption>…</figcaption></figure></div></section>
Photo that grows to fill the screen (LARGE): <section class="fl-grow" data-scene><div data-pin><figure><img …></figure></div></section>
Full-width drifting photo (LARGE): <figure class="fl-full" data-parallax-frame><img data-parallax="0.15" …></figure>
Footer: <footer class="fl-footer fl-dark" id="visit"><h2>…</h2><div><p>[address]</p><p>[opening hours]</p><p class="fl-small">Photos: …</p></div></footer>
Link style: <a class="fl-link" href="#visit">…</a>

Use data-reveal="up|left|right|scale|fade|clip" only where shown or on single blocks of text. Never put it on data-scene, data-pin or data-parallax.`;
