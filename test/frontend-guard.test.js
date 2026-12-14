// The guard-rails of the interface: what may be pasted as a lead, and what may be typed in a free field.
// The lists of sites are NEVER complete (a page about a person on a site we do not know will pass): these
// tests pin down the classes of ways around the guard that were found by the reviews, so that they stay closed.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const lib = (name) => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'lib', name)).href);

const reasonOf = async (input, options) => {
  const { checkLeadUrl } = await lib('safety.js');
  const result = checkLeadUrl(input, options);
  return result.ok ? 'ok' : result.reason;
};

// ---------- a search page is never a lead ----------

test('every address that Loupe builds itself (shops, maps, engines) is refused as a lead', async () => {
  const { checkLeadUrl } = await lib('safety.js');
  const { SHOP_COUNTRIES, shopLinks } = await lib('shops.js');
  const { textSearchLinks, mapSearchLinks, imageSearchLinks, areaSearchLinks } = await lib('engines.js');
  const generated = [];
  for (const country of SHOP_COUNTRIES) {
    for (const kind of ['package', 'clothing', 'toy', 'place', 'writing', 'unsure']) {
      for (const query of ['blue lunch box', 'Marazzi tiles', '"Sunny Day Snacks"']) {
        for (const link of shopLinks(country, query, kind)) generated.push([`shop ${country} ${link.id}`, link.url]);
      }
    }
  }
  for (const query of ['blue lunch box', 'Hotel Example Albuquerque']) {
    for (const link of textSearchLinks(query)) generated.push([`web ${link.id}`, link.url]);
    for (const link of mapSearchLinks(query)) generated.push([`map ${link.id}`, link.url]);
  }
  for (const link of imageSearchLinks('https://www.europol.europa.eu/cms/sites/default/files/a.png')) generated.push([`image ${link.id}`, link.url]);
  for (const link of areaSearchLinks()) generated.push([`area ${link.id}`, link.url]);
  assert.ok(generated.length > 60, `only ${generated.length} addresses were built`);
  const accepted = generated.filter(([, url]) => checkLeadUrl(url).ok);
  assert.deepEqual(accepted.map(([name, url]) => `${name}: ${url}`), []);
});

test('search and results pages of shops and engines are refused with their own reason', async () => {
  const pages = [
    'https://www.amazon.com/s?k=blue+lunch+box', 'https://www.amazon.co.uk/s/ref=nb_sb_noss?field-keywords=box', 'https://www.amazon.de/b?node=123',
    'https://www.ebay.com/sch/i.html?_nkw=blue+lunch+box', 'https://www.ebay.de/sch/Brotdosen/123/i.html',
    'https://www.etsy.com/search?q=lunch+box', 'https://www.walmart.com/search?q=lunch', 'https://www.aliexpress.com/wholesale?SearchText=box',
    'https://www.aliexpress.com/w/wholesale-lunch-box.html', 'https://www.vinted.fr/catalog?search_text=blue', 'https://www.leboncoin.fr/recherche?text=blue',
    'https://listado.mercadolibre.com.mx/blue-lunch', 'https://www.bol.com/nl/nl/s/?searchtext=box', 'https://www.subito.it/annunci-italia/vendita/usato/?q=box',
    'https://www.olx.pl/oferty/q-box/', 'https://www.kleinanzeigen.de/s-box/k0', 'https://www.google.com/search?q=blue+box', 'https://www.google.com/search?tbm=isch&q=x',
    'https://www.bing.com/search?q=x', 'https://yandex.com/search/?text=x', 'https://search.brave.com/search?q=x', 'https://www.startpage.com/do/search?q=x',
    'https://kagi.com/search?q=x', 'https://www.mojeek.com/search?q=x', 'https://www.ask.com/web?q=x', 'https://duckduckgo.com/?q=x',
    'https://www.google.com/maps/search/?api=1&query=hotel', 'https://www.google.com/maps/search/hotel+example', 'https://maps.apple.com/?q=hotel',
    'https://www.openstreetmap.org/search?query=hotel', 'https://images.google.com/', 'https://www.google.com/imgres?imgurl=x'
  ];
  for (const page of pages) assert.equal(await reasonOf(page), 'search-page', page);
  // the picture-search engines are refused too (as a search page, or as a link that hides another address)
  for (const page of ['https://lens.google.com/uploadbyurl?url=https%3A%2F%2Fa.example%2Fb.png', 'https://www.bing.com/images/searchbyimage?imgurl=x', 'https://tineye.com/search?url=x',
    'https://yandex.com/images/search?rpt=imageview&url=https%3A%2F%2Fa.example%2Fb.png']) {
    assert.ok(['search-page', 'redirector'].includes(await reasonOf(page)), page);
  }
});

test('one product page of the same shops is still accepted', async () => {
  const pages = [
    'https://www.amazon.com/dp/B000123456', 'https://www.amazon.com/Blue-Lunch-Box/dp/B000123456/ref=sr_1_1?keywords=box', 'https://www.ebay.com/itm/123456789012',
    'https://www.etsy.com/listing/123456/blue-box', 'https://www.walmart.com/ip/Blue-Box/12345', 'https://www.aliexpress.com/item/1005001234.html',
    'https://www.vinted.fr/items/12345-blue-box', 'https://www.leboncoin.fr/ad/jeux_jouets/2512345678', 'https://articulo.mercadolibre.com.mx/MLM-123-blue-box',
    'https://www.kleinanzeigen.de/s-anzeige/blaue-box/123-1-2', 'https://www.facebook.com/marketplace/item/123456789/', 'https://www.reddit.com/r/whatisthisthing/comments/abc/x/',
    'https://www.google.com/maps/place/Hotel+Example/@35.1,-106.6,17z', 'https://www.pinterest.com/pin/123456/', 'https://www.youtube.com/watch?v=abc123',
    'https://www.example-shop.de/produkt/blaue-box', 'https://shop.example.co.uk/p/1'
  ];
  for (const page of pages) assert.equal(await reasonOf(page), 'ok', page);
});

test('a direct picture file or a picture host is not a page (it shows nothing about where it is sold)', async () => {
  const pictures = [
    'https://m.media-amazon.com/images/I/71abc.jpg', 'https://i.ebayimg.com/images/g/abc/s-l1600.jpg', 'https://i.etsystatic.com/123/r/il/abc/1/il_fullxfull.jpg',
    'https://i.imgur.com/abc.png', 'https://shop.example/files/blue-box.webp', 'https://shop.example/p/box.JPEG?width=800', 'https://img.ltwebstatic.com/images3_pi/abc',
    'https://cdn.shopify.com/s/files/1/0001/abc.jpg', 'https://i.pinimg.com/originals/ab/cd/abc.jpg', 'https://ae01.alicdn.com/kf/abc.jpg'
  ];
  for (const picture of pictures) assert.equal(await reasonOf(picture), 'image-file', picture);
});

// ---------- no page about a person: the ways around that were found ----------

test('percent-encoded, doubled or dotted paths do not hide a profile', async () => {
  const hidden = [
    'https://medium.com/%40someone/a-post-123', 'https://www.ebay.com/%75sr/someone', 'https://www.ebay.com//usr/someone', 'https://www.etsy.com/%70eople/someone',
    'https://www.vinted.fr/%6Dember/12-someone', 'https://www.reddit.com//user/someone', 'https://www.reddit.com/%75ser/someone', 'https://www.amazon.com//gp/profile/amzn1.account.X',
    'https://www.facebook.com/marketplace/item/123/..%2F..%2Fsomeone', 'https://shop.example/%75ser/john.doe/p/1', 'https://example.com/%40someone'
  ];
  for (const address of hidden) assert.ok(['social-profile', 'person-page'].includes(await reasonOf(address)), address);
});

test('the language prefix of a shop does not hide a profile (Amazon "/-/es/", "/fr/profil/")', async () => {
  const prefixed = [
    'https://www.amazon.com/-/es/gp/profile/amzn1.account.X', 'https://www.amazon.de/-/en/gp/profile/amzn1.account.X', 'https://www.amazon.com/gp/aw/profile/X',
    'https://www.amazon.com/gp/cdp/member-reviews/X', 'https://www.amazon.com/registry/wedding/X', 'https://www.amazon.com/baby-reg/X', 'https://www.amazon.com/sp?seller=A1B2C3',
    'https://www.amazon.com/s?me=A1B2C3', 'https://www.ebay.com/sch/someone/m.html', 'https://www.ebay.com/sch/i.html?_ssn=someone', 'https://shop.example/fr/profil/someone'
  ];
  for (const address of prefixed) assert.notEqual(await reasonOf(address), 'ok', address);
});

test('profiles on sub-domains and on the other pages of the big networks', async () => {
  const { personPageReason } = await lib('safety.js');
  const profiles = [
    'https://someone.medium.com/a-post-123', 'https://www.reddit.com/r/u_someone/', 'https://www.youtube.com/watchjohn', 'https://www.youtube.com/shortsjohn',
    'https://www.google.com/maps/contrib/112233445566778899000/reviews', 'https://maps.google.com/maps/contrib/112233445566778899000',
    'https://www.airbnb.com/users/show/123456', 'https://www.gumtree.com/user/someone', 'https://www.gumtree.com/s-seller/someone', 'https://offerup.com/profile/someone',
    'https://www.tradera.com/profile/someone', 'https://imgur.com/user/someone', 'https://cash.app/$someone', 'https://perfil.mercadolibre.com.mx/SOMESELLER',
    'https://www.facebook.com/people/Some-One/100001234567890/', 'https://www.facebook.com/someone', 'https://www.instagram.com/someone/', 'https://www.tiktok.com/@someone',
    'https://x.com/someone', 'https://github.com/someone', 'https://www.linkedin.com/in/someone'
  ];
  for (const address of profiles) assert.ok(personPageReason(address), address);
});

test('picture hosts of the networks, short links, mirrors and viewers are refused', async () => {
  const refused = {
    'social-profile': [
      'https://scontent.cdninstagram.com/v/abc', 'https://scontent.xx.fbcdn.net/v/t1/abc', 'https://pbs.twimg.com/media/abc', 'https://i.redd.it/abc',
      'https://media.discordapp.net/attachments/1/2/a', 'https://telegra.ph/Some-page-01-01', 'https://fxtwitter.com/someone/status/1', 'https://vxtwitter.com/someone/status/1',
      'https://fixupx.com/someone/status/1', 'https://xcancel.com/someone', 'https://ddinstagram.com/p/abc', 'https://vxtiktok.com/@someone/video/1', 'https://imginn.com/someone/',
      'https://www.picuki.com/profile/someone', 'https://dumpor.com/v/someone', 'https://redlib.catsarch.com/user/someone', 'https://piped.video/@someone',
      'https://api.whatsapp.com/send?phone=15055550134', 'https://wa.me/15055550134'
    ],
    'short-link': ['https://bit.ly/abc', 'https://redd.it/abc', 'https://flic.kr/p/abc', 'https://bit.do/abc', 'https://tiny.one/abc', 'https://s.id/abc', 'https://shorturl.asia/abc',
      'https://share.google/abc', 'https://g.page/some-place', 'https://amzn.eu/d/abc', 'https://t.co/abc'],
    redirector: ['https://www.google.com/url?q=https://shop.example/a', 'https://googleads.g.doubleclick.net/pcs/click?adurl=https://shop.example/a',
      'https://shop.example/out?l=https%3A%2F%2Fother.example%2Fp', 'https://l.facebook.com/l.php?u=https%3A%2F%2Fshop.example'],
    mirror: ['https://web.archive.org/web/2020/https://shop.example/p', 'https://proxysite.com/process.php?d=abc', 'https://webcache.googleusercontent.com/search?q=cache:x']
  };
  for (const [reason, addresses] of Object.entries(refused)) {
    // the picture hosts of the networks are refused as a picture or as a profile: either is right
    const allowed = reason === 'social-profile' ? ['social-profile', 'image-file'] : [reason];
    for (const address of addresses) assert.ok(allowed.includes(await reasonOf(address)), `${address} -> ${await reasonOf(address)}`);
  }
});

test('people search, face search and adult sites are refused', async () => {
  const people = ['https://pimeyes.com/en', 'https://facecheck.id/', 'https://search4faces.com/', 'https://lenso.ai/', 'https://www.ancestry.com/genealogy/records/john-doe',
    'https://www.findagrave.com/memorial/123/john-doe', 'https://www.truecaller.com/search/us/5055550134', 'https://www.classmates.com/people/John-Doe',
    'https://www.peoplefinders.com/name/john-doe', 'https://www.nsopw.gov/', 'https://www.whitepages.com/name/John-Doe'];
  for (const address of people) assert.ok(['social-profile', 'person-page', 'search-page'].includes(await reasonOf(address)), address);
  for (const address of ['https://pornhub.com/view_video.php?viewkey=abc', 'https://chaturbate.com/someone/', 'https://tinder.com/@someone', 'https://onlyfans.com/someone']) {
    assert.notEqual(await reasonOf(address), 'ok', address);
  }
  assert.equal(await reasonOf('http://abcdefghijklmnop.onion/'), 'private-host');
});

test('an address that carries an e-mail address or a phone number is refused, and so are private files', async () => {
  assert.equal(await reasonOf('https://shop.example/p/1?email=bob%40example.com&phone=5055550134'), 'personal-data');
  assert.equal(await reasonOf('https://shop.example/p/1?e=mary.smith@example.com'), 'personal-data');
  assert.equal(await reasonOf('https://drive.google.com/file/d/abc/view'), 'private-file');
  assert.equal(await reasonOf('https://www.dropbox.com/s/abc/file.pdf'), 'private-file');
  assert.equal(await reasonOf('https://wetransfer.com/downloads/abc'), 'private-file');
  assert.equal(await reasonOf('https://shop.example/p/1?token=abcdef&sid=123'), 'ok');
});

test('two addresses pasted together are refused, never merged into one', async () => {
  const one = 'https://www.amazon.com/dp/B000123456';
  const two = 'https://www.ebay.com/itm/123456789012';
  for (const pasted of [`${one} ${one}`, `${one}\n${two}`, `${one}\r\n${two}\r\n`, `${one},${two}`, `${one}${two}`, `${one}\t${two}`, `${one} ${two} https://shop.example/p/1`]) {
    assert.equal(await reasonOf(pasted), 'multiple', JSON.stringify(pasted));
  }
  // one address with spaces around it, or a sentence that is not an address, is not "multiple"
  assert.equal(await reasonOf(`  ${one}  `), 'ok');
  assert.equal(await reasonOf('not a link'), 'invalid');
  assert.equal(await reasonOf('https://web.archive.org/web/2020/https://shop.example/p'), 'mirror');
});

test('the lists of sites are not complete: the code says so, and unknown shops are accepted', async () => {
  const fs = require('node:fs');
  const code = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'lib', 'urlguard.js'), 'utf8');
  assert.match(code, /never (complete|exhaustive)|not (complete|exhaustive)/i);
  assert.equal(await reasonOf('https://www.unknown-shop.example/products/blue-box'), 'ok');
});

test('every reason that the guard can give has a sentence in every language', async () => {
  const fs = require('node:fs');
  const reasons = ['empty', 'too-long', 'multiple', 'invalid', 'scheme', 'private-host', 'credentials', 'short-link', 'redirector', 'mirror', 'private-file',
    'image-file', 'adult', 'social-profile', 'person-page', 'search-page', 'personal-data', 'official', 'duplicate', 'level',
    'note-email', 'note-handle', 'note-profile', 'note-phone'];
  const dir = path.join(__dirname, '..', 'public', 'i18n');
  for (const file of fs.readdirSync(dir).filter((name) => /^[a-z]{2}\.json$/.test(name))) {
    const catalog = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    for (const reason of reasons) assert.ok(catalog[`found.err.${reason}`], `${file}: found.err.${reason}`);
  }
});

// ---------- free fields ----------

test('free fields refuse e-mails, user names, links to profiles and real phone numbers', async () => {
  const { checkText } = await lib('safety.js');
  const refused = [
    ['bob@example.com', 'email'], ['bob.smith+x@mail.example.co.uk', 'email'], ['bob @ example.com', 'email'], ['bob at example dot com', 'email'],
    ['bob[at]example.com', 'email'], ['bob(at)example.com', 'email'], ['bob＠example.com', 'email'],
    ['@someone', 'handle'], ['(@someone)', 'handle'], ['"@someone"', 'handle'], ['IG@someone', 'handle'], ['insta: someone_99', 'handle'], ['ig: johndoe', 'handle'],
    ['snap: johndoe', 'handle'], ['find him on instagram as johndoe', 'handle'], ['u/johndoe', 'handle'], ['/u/johndoe', 'handle'], ['@j', 'handle'],
    ['instagram.com/johndoe', 'profile'], ['https://instagram.com/johndoe', 'profile'], ['facebook.com/john.doe', 'profile'], ['linkedin.com/in/john-doe', 'profile'],
    ['johndoe.tumblr.com', 'profile'],
    ['call 505-555-0134', 'phone'], ['call (505) 555-0134', 'phone'], ['505.555.0134', 'phone'], ['5055550134', 'phone'], ['1-505-555-0134', 'phone'], ['+1 505 555 0134', 'phone'],
    ['15055550134', 'phone'], ['06 12 34 56 78', 'phone'], ['0612345678', 'phone'], ['+33 6 12 34 56 78', 'phone'], ['0033612345678', 'phone'], ['+44 7911 123456', 'phone'],
    ['07911 123456', 'phone'], ['55 1234 5678', 'phone'], ['+34 612 34 56 78', 'phone'], ['612 34 56 78', 'phone'], ['612345678', 'phone'], ['600 123 456', 'phone'],
    ['+49 151 12345678', 'phone'], ['0151 12345678', 'phone'], ['1 800 225 5324', 'phone'], ['1-800-CALL-FBI', 'phone'], ['call 1-800-FLOWERS', 'phone'],
    ['five oh five five five five zero one three four', 'phone'], ['505 five five five 0134', 'phone'], ['５０５５５５０１３４', 'phone'], ['٠٥٠٥٥٥٥٠١٣٤', 'phone'],
    ['505-555-O134', 'phone'], ['tel:+15055550134', 'phone'], ['5 0 5 5 5 5 0 1 3 4', 'phone'], ['505​555​0134', 'phone'], ['505/555/0134', 'phone'],
    ['505_555_0134', 'phone'], ['tel5055550134', 'phone'], ['wa.me/15055550134', 'phone']
  ];
  const wrong = [];
  for (const [text, reason] of refused) {
    const result = checkText(text);
    // wa.me/<number> is a link to an account: refused either way
    if (result.ok || (result.reason !== reason && !(text.startsWith('wa.me') && result.reason === 'profile'))) wrong.push(`${text} -> ${result.ok ? 'accepted' : result.reason} (wanted ${reason})`);
  }
  assert.deepEqual(wrong, []);
});

test('free fields keep barcodes, dates, sizes, prices, model numbers and ordinary sentences', async () => {
  const { checkText } = await lib('safety.js');
  const fine = [
    'EAN-13 4006381333931', 'EAN 13: 4006381333931', 'EAN13 4006381333931', 'EAN-8 96385074', 'UPC-A 012345678905', 'UPC-E 01234565', 'Code-barres: 3 017620 422003',
    'barcode: 5 000112 637922', 'GTIN 4006381333931', 'GTIN-13 4006381333931', 'ISBN-13 9780306406157', 'ISBN-10 0306406152', 'ISBN 0-306-40615-2', 'ISBN 978-0-306-40615-7',
    'model 1234567890', 'Part No. 12-345-678-90', 'sizes 10 12 14 16 18', 'dimensions 120 80 60 40', '2024-06-15 12 units', '2024-06-15 14:30', '2021 06 15 14 30',
    '15 06 2021', '15.06.2021', '15 06 2021 14 30', 'June 2019', '2018-2020', '1998 to 2004', 'style 4421 5530 7710', 'Lot 20190612 A', 'serial 1234-5678-9012',
    'SKU 123456789', 'item 123456789012', 'height 150 cm width 90 cm', '12 x 18 x 30', '1/2 inch, 3/4 inch, 5/8 inch', '10-12 years', 'ages 3 4 5 6 7 8 9',
    'US size 6 7 8 9 10 11', 'tel. N/A', 'TM 2019', 'Order 123-4567890-1234567', 'ASIN B000123456', 'zip 87101', 'zip 87101-1234', 'PO Box 12345', 'Albuquerque NM 87101',
    'phone number on the lid is blurred', 'tel on box', 'Barcode 4006381333931', 'EAN 4 006381 333931', 'GTIN-14 10012345678902', 'sold 2019 03 2020', 'size 12 34 56',
    'price 12.50 15.00 20.00', '2019-03-20', '03/20/2019', '20240615', '202406151230', 'item #1234567', 'ISBN 0306406152', 'ebay item 123456789012', 'lot 1234 5678',
    'made in 1987, 100% cotton', 'Sold in Spain, same pattern on the lid', 'price @12.50', '3 @ 2.50 each', 'size S/M @ $12', 'email@ in picture', 'call 911',
    'MARAZZI Made in Italy', 'sold at amazon.com', 'www.shop.com', 'instagram as seen on tv', 'ask Maria at the shop', 'the blue lunch box, with 3 holes and a 12 cm lid'
  ];
  const wrong = [];
  for (const text of fine) {
    const result = checkText(text);
    if (!result.ok) wrong.push(`${text} -> ${result.reason}`);
  }
  assert.deepEqual(wrong, []);
});

test('the words read in a picture lose the contact details, and the screen can say how many (never in silence)', async () => {
  const { cleanReadText, removePersonalData } = await lib('safety.js');
  const cleaned = cleanReadText('SHOP TEL 505 555 0134 mail a@b.com @foo EST 1987\nline2 4006381333931');
  assert.match(cleaned.text, /SHOP/);
  assert.match(cleaned.text, /EST 1987/);
  assert.match(cleaned.text, /4006381333931/);
  assert.doesNotMatch(cleaned.text, /505|a@b\.com|@foo/);
  assert.deepEqual(cleaned.removed, { email: 1, handle: 1, profile: 0, phone: 1 });
  assert.equal(cleaned.total, 3);
  // barcodes, item numbers and sizes of a label are kept as they are
  for (const label of ['EAN-13 4006381333931', 'ITEM 1234567890 MADE IN CHINA', 'SIZE 10 12 14 16 18\nLOT 20240615']) {
    const result = cleanReadText(label);
    assert.equal(result.text, label);
    assert.equal(result.total, 0);
  }
  assert.equal(removePersonalData('visit instagram.com/johndoe now').includes('johndoe'), false);
  assert.equal(cleanReadText('').total, 0);
  assert.equal(cleanReadText(undefined).text, '');
});

test('the reasons of the free-field guard have a screen sentence, the text is never changed', async () => {
  const { checkText, checkNote } = await lib('safety.js');
  const result = checkNote('  call   505 555 0134 ');
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'phone');
  assert.equal(result.text, 'call 505 555 0134'); // only the spaces are tidied; nothing is cut
  assert.equal(checkText('a\nb', { keepLines: true }).text, 'a\nb');
  assert.equal(checkText('a\nb').text, 'a b');
  assert.equal(checkText('x'.repeat(500), { max: 50 }).text.length, 50);
});
