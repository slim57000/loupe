// Address guard-rails: what a lead may be. Pure functions, no DOM.
//
// Loupe never works on people. A lead must be a shop, a catalog, a product page or a place: never a
// personal profile, never the page of a seller or a member, never a list of search results (it shows
// no object), never a picture file or a picture host (it shows no page), never a short link or a copy of
// a page (we could not see where it leads).
//
// READ THIS BEFORE ADDING A RULE. Every list below is a BLOCK list, so it is NEVER complete: new
// sites, mirrors, front-ends of social networks and tracking hosts appear every week. These rules catch
// the common cases and the known tricks (upper case, percent-encoding, double slashes, a language prefix,
// a mirror host...); they do not prove that an address is safe. The real protection is the whole design:
// Loupe never searches for a person, the volunteer is told not to use pages about people, nothing is
// sent by Loupe, and the agency reads every message. When a new bypass is found, add it here AND to
// test/frontend-guard.test.js.

import { registrableDomain } from './evidence.js';

const MAX_URL_LENGTH = 2000;

// Hosts of programs and agencies: they are the source of the picture, not a lead.
export const OFFICIAL_HOSTS = [
  'europol.europa.eu', 'dhs.gov', 'fbi.gov', 'ncmec.org', 'missingkids.org', 'cybertip.org', 'cybertip.ca', 'cyberaide.ca',
  'accce.gov.au', 'afp.gov.au', 'inhope.org', 'iwf.org.uk'
];

// ---------- lists of hosts ----------

// Social networks and "link in bio" pages: the pages are almost always about people.
const STRICT_SOCIAL = [
  'instagram.com', 'instagr.am', 'ig.me', 'tiktok.com', 'x.com', 'twitter.com', 'snapchat.com', 'threads.net', 'threads.com',
  'vk.com', 'vk.ru', 'ok.ru', 'weibo.com', 'weibo.cn', 'telegram.me', 'telegram.dog', 't.me', 'discord.com', 'discord.gg',
  'discordapp.com', 'onlyfans.com', 'fansly.com', 'fanvue.com', 'justfor.fans', 'kik.com', 'bsky.app', 'tumblr.com',
  'linktr.ee', 'beacons.ai', 'beacons.page', 'bio.link', 'linkin.bio', 'lnk.bio', 'allmylinks.com', 'solo.to', 'campsite.bio',
  'tap.bio', 'taplink.cc', 'lit.link', 'bio.site', 'komi.io', 'stan.store', 'msha.ke', 'hoo.be', 'linkpop.com',
  'about.me', 'lemon8-app.com', 'whatsapp.com', 'wa.me', 'line.me', 'vsco.co', 'mastodon.social', 'mstdn.social',
  'mastodon.online', 'fosstodon.org', 'pixelfed.social', 'misskey.io', 'bereal.com', 'gab.com', 'truthsocial.com',
  'gettr.com', 'parler.com', 'mewe.com', 'minds.com', 'twitch.tv', 'kick.com', 'xiaohongshu.com', 'xhslink.com',
  'douyin.com', 'kuaishou.com', 'wechat.com', 'weixin.qq.com', 'patreon.com', 'ko-fi.com', 'buymeacoffee.com',
  'cash.app', 'cashapp.com', 'venmo.com', 'paypal.me', 'deviantart.com', 'behance.net', 'dribbble.com', 'm.me', 'messenger.com',
  'signal.me', 'viber.com', 'space.bilibili.com', 'ask.fm', 'curiouscat.me', 'tellonym.me', 'nextdoor.com', 'myspace.com',
  'livejournal.com', 'zalo.me',
  // front-ends and viewers that show the same people with another address
  'fxtwitter.com', 'vxtwitter.com', 'fixupx.com', 'fixvx.com', 'twittpr.com', 'xcancel.com', 'twstalker.com',
  'ddinstagram.com', 'kkinstagram.com', 'instagramez.com', 'imginn.com', 'picuki.com', 'dumpor.com', 'picnob.info',
  'pixwox.com', 'gramhir.com', 'instastories.watch', 'storiesig.info', 'vxtiktok.com', 'tfxktok.com', 'tnktok.com',
  'fxtiktok.com', 'tikwm.com', 'snaptik.app', 'ssstik.io', 'vxreddit.com', 'rxddit.com', 'facebed.com', 'yewtu.be'
];
// Hosts whose first label tells what they are (an instance of a viewer is hosted under any domain).
const SOCIAL_HOST_PATTERNS = [
  /(^|\.)nitter\.[a-z.]+$/, /(^|\.)pinterest\.[a-z.]+$/,
  /^(redlib|libreddit|teddit|invidious|piped|bibliogram|proxitok|rimgo|scribe|libmedium|xcancel|nitter)\./
];
const FACEBOOK = ['facebook.com', 'fb.com', 'fb.me', 'fb.watch', 'facebook.net'];
const LINKEDIN = ['linkedin.com'];
const YOUTUBE = ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'm.youtube.com'];
const REDDIT = ['reddit.com'];

// Sites that show or look for people (faces, names, phone numbers): refused as pages about a person.
const PEOPLE_SEARCH = [
  'whitepages.com', 'whitepages.ca', 'spokeo.com', 'pipl.com', 'truepeoplesearch.com', 'fastpeoplesearch.com', 'beenverified.com',
  'radaris.com', 'peekyou.com', 'intelius.com', 'thatsthem.com', 'zabasearch.com', 'mylife.com', '192.com', 'truthfinder.com',
  'instantcheckmate.com', 'peoplefinders.com', 'nuwber.com', 'clustrmaps.com', 'familytreenow.com', 'anywho.com', '411.com',
  'ussearch.com', 'peoplelooker.com', 'publicrecords.com', 'checkpeople.com', 'smartbackgroundchecks.com',
  'advancedbackgroundchecks.com', 'usphonebook.com', 'idcrawl.com', 'social-searcher.com', 'webmii.com', 'yasni.com',
  'ancestry.com', 'myheritage.com', 'findagrave.com', 'truecaller.com', 'getcontact.com', 'sync.me', 'classmates.com',
  'nsopw.gov', 'familywatchdog.us',
  // face search
  'pimeyes.com', 'facecheck.id', 'search4faces.com', 'lenso.ai', 'berify.com', 'findclone.ru', 'betaface.com', 'clearview.ai'
];

// Adult, cam and dating sites: never a source of a lead.
const ADULT_AND_DATING = [
  'pornhub.com', 'xvideos.com', 'xnxx.com', 'xhamster.com', 'redtube.com', 'youporn.com', 'spankbang.com', 'eporner.com',
  'tnaflix.com', 'tube8.com', 'erome.com', 'chaturbate.com', 'stripchat.com', 'bongacams.com', 'cam4.com', 'livejasmin.com',
  'myfreecams.com', 'camsoda.com', 'rule34.xxx', 'e621.net', 'gelbooru.com',
  'tinder.com', 'bumble.com', 'hinge.co', 'badoo.com', 'grindr.com', 'okcupid.com', 'match.com', 'plentyoffish.com', 'pof.com',
  'ashleymadison.com', 'meetic.com', 'meetic.fr', 'happn.com', 'ourtime.com', 'eharmony.com', 'skout.com', 'tagged.com',
  'meetme.com', 'zoosk.com', 'feeld.co', 'lovoo.com', 'mamba.ru'
];
const ADULT_SUFFIX = /\.(xxx|porn|sex|sexy|adult|cam)$/;

// Private files and spaces: nobody else can check what they hold.
const PRIVATE_FILES = [
  'drive.google.com', 'docs.google.com', 'sheets.google.com', 'slides.google.com', 'forms.google.com', 'photos.google.com',
  'photos.app.goo.gl', 'dropbox.com', 'dropboxusercontent.com', 'wetransfer.com', 'we.tl', 'mega.nz', 'mega.io',
  'onedrive.live.com', '1drv.ms', 'sharepoint.com', 'icloud.com', 'box.com', 'mediafire.com', '4shared.com', 'sendspace.com',
  'pcloud.com', 'gofile.io', 'file.io', 'transfer.sh'
];

// Picture hosts and the CDN hosts of shops and networks: they hold a picture, not a page.
const IMAGE_HOSTS = [
  'media-amazon.com', 'ssl-images-amazon.com', 'images-amazon.com', 'amazon-adsystem.com', 'ebayimg.com', 'ebaystatic.com',
  'etsystatic.com', 'imgur.com', 'imgbb.com', 'ibb.co', 'postimg.cc', 'postimages.org', 'imgbox.com', 'prnt.sc', 'prntscr.com',
  'gyazo.com', 'alicdn.com', 'aliexpress-media.com', 'walmartimages.com', 'ltwebstatic.com', 'kwcdn.com', 'pinimg.com',
  'cdn.shopify.com', 'shopifycdn.com', 'scene7.com', 'cloudfront.net', 'cloudinary.com', 'imagekit.io', 'imgix.net',
  'fbcdn.net', 'cdninstagram.com', 'twimg.com', 'tiktokcdn.com', 'i.redd.it', 'preview.redd.it', 'external-preview.redd.it',
  'v.redd.it', 'discordapp.net', 'cdn.discordapp.com', 'telegra.ph', 'ytimg.com', 'ggpht.com', 'googleusercontent.com',
  'gstatic.com', 'images.vinted.net', 'mlstatic.com', 'olxcdn.com', 'allegroimg.com', 'cdn.wallapop.com',
  'img.kleinanzeigen.de', 'img.ebay-kleinanzeigen.de', 'img.leboncoin.fr', 'images.unsplash.com', 'static.zara.net'
];
const IMAGE_FILE = /\.(jpe?g|jfif|png|gif|webp|avif|bmp|svg|heic|heif|tiff?|ico)$/i;

// Short links hide where they lead: the person must open them and copy the final address.
const SHORTENERS = [
  'bit.ly', 'bitly.com', 't.co', 'tinyurl.com', 'tiny.cc', 'goo.gl', 'g.co', 'lnkd.in', 'ow.ly', 'is.gd', 'v.gd', 'buff.ly',
  'cutt.ly', 'rebrand.ly', 'rb.gy', 'shorturl.at', 't.ly', 'bl.ink', 'trib.al', 'dlvr.it', 'ift.tt', 'wp.me', 'amzn.to',
  'amzn.eu', 'amzn.asia', 'amzn.com', 'a.co', 'ebay.us', 'ebay.to', 'etsy.me', 'pin.it', 's.click.aliexpress.com',
  'a.aliexpress.com', 'vm.tiktok.com', 'vt.tiktok.com', 'smarturl.it', 'lnk.to', 'shope.ee', 'spoti.fi', 'dub.sh', 'qrco.de',
  'adf.ly', 'bc.vc', 'ouo.io', 'shorte.st', 'clck.ru', 'vk.cc', 'u.to', 'x.co', 'po.st', 'su.pr', 'fw.to', 'm.tb.cn', 'e.tb.cn',
  's.click.taobao.com', 'tidd.ly', 'snip.ly', 'short.io', 'shorturl.com', 'urlz.fr', 'hyperurl.co', 'gg.gg', 'chilp.it',
  'redd.it', 'flic.kr', 'bit.do', 'tiny.one', 's.id', 'shorturl.asia', 'share.google', 'g.page', 'geni.us', 'ln.is', 'tr.ee',
  'urlr.me', 'soo.gd', 'mcaf.ee', 'shrtco.de', 'lstu.fr'
];

// Pages that only send the visitor somewhere else (tracking, affiliate and safety redirects).
const REDIRECTORS = [
  'l.facebook.com', 'lm.facebook.com', 'l.instagram.com', 'l.messenger.com', 'l.threads.net', 'out.reddit.com', 'urldefense.com',
  'urldefense.proofpoint.com', 'linkprotect.cudasvc.com', 'safelinks.protection.outlook.com', 'click.linksynergy.com',
  'linksynergy.com', 'shareasale.com', 'awin1.com', 'prf.hn', 'anrdoezrs.net', 'jdoqocy.com', 'tkqlhce.com', 'dpbolvw.net',
  'kqzyfj.com', 'clickbank.net', 'go.redirectingat.com', 'redirectingat.com', 'skimresources.com', 'viglink.com',
  'sovrn.co', 'howl.me', 'rstyle.me', 'magik.ly', 'track.adtraction.com', 'ad.admitad.com', 'doubleclick.net',
  'googleadservices.com', 'clk.tradedoubler.com', 'partnerize.com', 'pjtra.com', 'pntra.com', 'pntrs.com', 'pntrac.com',
  'sjv.io', 'evyy.net', 'ojrq.net', '7eer.net', 'r.srvtrck.com', 'dartsearch.net', 'flexlinks.com'
];
// Names of address parameters that carry the real destination of a redirect.
const REDIRECT_PARAMS = /^(url|u|link|redirect|redir|redirect_?url|redirect_?uri|redirect_?to|target|target_?url|dest|destination|dest_?url|goto|to|out|ru|continue|next|return|return_?url|r|q|adurl|href|l|uri|uddg|murl)$/i;
// "https://" written in a parameter, once or twice encoded, or in base64.
const URL_VALUE = /^(https?:)?\/\/|^https?(:|%3a)(\/\/|%2f%2f)|^(a1)?aHR0c[HD]/i;

// Copies and mirrors of a page, and web proxies: the copy can differ from the real page and may hide a profile.
const MIRRORS = [
  'web.archive.org', 'archive.ph', 'archive.is', 'archive.today', 'archive.li', 'archive.vn', 'archive.fo', 'archive.md',
  'webcache.googleusercontent.com', 'cc.bingj.com', 'translate.goog', 'translate.google.com', 'translate.googleusercontent.com',
  'cdn.ampproject.org', 'r.jina.ai', '12ft.io', 'removepaywall.com', 'outline.com', 'googleweblight.com', 'cachedview.nl',
  'megalodon.jp', 'timetravel.mementoweb.org', 'perma.cc', 'ghostarchive.org', 'proxysite.com', 'croxyproxy.com', 'kproxy.com',
  '4everproxy.com', 'proxyium.com', 'hidester.com', 'filterbypass.me', 'anonymouse.org', 'webproxy.to'
];

// Search engines (they show results, never an object), including image search by address.
const SEARCH_ENGINE_HOST = new RegExp(`(^|\\.)(${[
  'google\\.[a-z.]+', 'bing\\.com', 'yandex\\.[a-z.]+', 'ya\\.ru', 'tineye\\.com', 'duckduckgo\\.com', 'baidu\\.com',
  'ecosia\\.org', 'qwant\\.com', 'brave\\.com', 'startpage\\.com', 'kagi\\.com', 'mojeek\\.com', 'ask\\.com', 'aol\\.com',
  'naver\\.com', 'seznam\\.cz', 'sogou\\.com', 'so\\.com', 'swisscows\\.com', 'metager\\.org', 'searx\\.[a-z.]+', 'you\\.com',
  'perplexity\\.ai', 'phind\\.com', 'yep\\.com', 'dogpile\\.com', 'lycos\\.com', 'presearch\\.com', 'rambler\\.ru',
  'saucenao\\.com', 'iqdb\\.org', 'ascii2d\\.net', 'karmadecay\\.com',
  'search\\.yahoo\\.[a-z.]+', 'images\\.search\\.yahoo\\.[a-z.]+', 'yahoo\\.com', 'maps\\.apple\\.com'
].join('|')})$`);

// ---------- helpers ----------

// Characters that cannot be seen and are used to break a word: soft hyphen, zero-width, bidi marks.
const INVISIBLE = /[­​-‏‪-‮⁠-⁤﻿]/g;

function hostMatches(host, list) {
  return list.some((entry) => host === entry || host.endsWith(`.${entry}`));
}

function parse(urlString) {
  try {
    return new URL(urlString);
  } catch {
    return null;
  }
}

function safeDecode(text) {
  let value = String(text);
  for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(value); i += 1) {
    let next;
    try {
      next = decodeURIComponent(value);
    } catch {
      // a half-written escape: decode the plain letters only
      next = value.replace(/%([0-7][0-9a-f])/gi, (match, hex) => String.fromCharCode(parseInt(hex, 16)));
    }
    if (next === value) break;
    value = next;
  }
  return value;
}

/**
 * The path of an address the way a server reads it: percent-encoding decoded (twice if needed),
 * look-alike and invisible characters removed, doubled slashes folded, and the language prefix of
 * Amazon ("/-/es/gp/profile") taken off. All the rules below look at this path, never at the raw one.
 */
export function cleanPath(pathname) {
  let path = safeDecode(pathname || '/');
  path = path.normalize('NFKC').replace(INVISIBLE, '').replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  // "/a/b/../c" is "/a/c": a "..%2F" hidden in the address must not let a profile pass as a product
  const kept = [];
  for (const segment of path.split('/')) {
    if (segment === '..') kept.pop();
    else if (segment !== '.') kept.push(segment);
  }
  path = kept.join('/').replace(/\/{2,}/g, '/');
  path = path.replace(/^\/-\/[a-z]{2}(?:[_-][a-z]{2,4})?(?=\/|$)/i, '');
  return path.startsWith('/') ? path : `/${path}`;
}

const LOCALE = /^[a-z]{2}(?:[_-][a-z]{2,4})?$/i;

/** Path segments, without the language prefix ("/fr/profil/x" -> ["profil", "x"]). */
function segmentsWithoutLocale(path) {
  const segments = path.split('/').filter(Boolean);
  let skip = 0;
  while (skip < 2 && skip < segments.length - 1 && LOCALE.test(segments[skip])) skip += 1;
  return segments.slice(skip);
}

function view(urlString) {
  const url = parse(urlString);
  if (!url) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const path = cleanPath(url.pathname);
  return { url, host, path, bare: segmentsWithoutLocale(path), params: url.searchParams };
}

const baseHost = (host) => host.replace(/^(www|m|mobile|touch|web|mbasic)\./, '');

// ---------- tracking parameters ----------

// Tracking and affiliate parameters: removed, so nobody else's affiliate tag travels into a report.
const TRACKING_KEYS = new Set([
  'fbclid', 'gclid', 'gclsrc', 'dclid', 'wbraid', 'gbraid', 'msclkid', 'igshid', 'igsh', 'mc_eid', 'mc_cid', 'yclid', '_ga', '_gl',
  'ref', 'tag', 'qid', 'sr', 'linkcode', 'linkid', 'ascsubtag', 'creative', 'creativeasin', 'camp', 'th', 'psc',
  '_encoding', 'keywords', 'crid', 'sprefix', 'spm', 'scm', 'smid', 'srsltid', 'mkevt', 'mkcid', 'mkrid', 'campid', 'toolid',
  'customid', 'mkgroupid', 'ttclid', 'twclid', 'li_fat_id', 'epik', 'cmpid', 'affid', 'aff_id', 'aff', 'affiliate',
  'affiliate_id', 'partner', 'partnerid', 'source', 'sourceid', 'campaign', 'trk', 'trkid', 'click_id', 'clickid', 'irclickid',
  'ranmid', 'raneaid', 'ransiteid', '_hsenc', '_hsmi', 'oly_enc_id', 'oly_anon_id', 'vero_id', 'vero_conv'
]);
const TRACKING_PREFIXES = ['utm_', 'pd_rd_', 'pf_rd_', 'ga_', 'hsa_', 'mtm_', 'pk_', 'ref_'];

function isTrackingKey(key) {
  const lower = key.toLowerCase();
  return TRACKING_KEYS.has(lower) || TRACKING_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

/**
 * Turn what a person typed or pasted into a clean https/http address.
 * Returns { ok:true, url, host, domain } or { ok:false, reason } where reason is one of:
 * empty, too-long, multiple, invalid, scheme, private-host, credentials.
 * Only the edges are trimmed: an address pasted twice, or two addresses on two lines, is refused
 * ("multiple") and never glued into one.
 */
export function normalizeUrl(input) {
  let text = String(input ?? '').replace(INVISIBLE, '').trim();
  if (!text) return { ok: false, reason: 'empty' };
  if (text.length > MAX_URL_LENGTH) return { ok: false, reason: 'too-long' };
  // people may paste with surrounding quotes or angle brackets
  text = text.replace(/^[<"'“‘(]+|[>"'”’).,;]+$/g, '').trim();
  if (!text) return { ok: false, reason: 'empty' };
  // two addresses, on several lines, with spaces or glued together: refused, never merged into one.
  // (An address inside another one, after "=", "/", "?", "&" or ":", is a redirector or a copy: other reasons.)
  if (/[^=/?&:]https?:\/\//i.test(text.slice(1))) return { ok: false, reason: 'multiple' };
  if (/\s/.test(text)) {
    const parts = text.split(/\s+/).filter((part) => /[./]/.test(part));
    return { ok: false, reason: parts.length > 1 ? 'multiple' : 'invalid' };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^https?:\/\//i.test(text)) {
    // "javascript:", "data:", "file:", "mailto:" and so on; but accept "example.com:8080/x"
    if (!/^[a-z0-9.-]+:\d+(\/|$)/i.test(text)) return { ok: false, reason: 'scheme' };
  }
  if (!/^https?:\/\//i.test(text)) text = `https://${text.replace(/^\/\//, '')}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, reason: 'scheme' };
  if (url.username || url.password) return { ok: false, reason: 'credentials' };
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host.includes('.') || /\.(local|localhost|internal|lan|home|test|invalid|onion)$/.test(host)) {
    return { ok: false, reason: host.includes('.') ? 'private-host' : 'invalid' };
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[')) {
    return { ok: false, reason: 'private-host' };
  }
  if (!/^[a-z0-9.-]+$/.test(host) || host.split('.').some((label) => !label || label.startsWith('-') || label.endsWith('-'))) {
    return { ok: false, reason: 'invalid' };
  }
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (isTrackingKey(key)) url.searchParams.delete(key);
  }
  const clean = url.toString().replace(/\?$/, '');
  return { ok: true, url: clean, host, domain: registrableDomain(host) };
}

// ---------- copies, short links, redirects ----------

/** Is this address a copy or a mirror of another page (web archive, cache, translation, AMP, web proxy)? */
export function isMirrorUrl(urlString) {
  const v = view(urlString);
  if (!v) return false;
  if (hostMatches(v.host, MIRRORS)) return true;
  if (/(^|\.)archive\.org$/.test(v.host) && /^\/(web|wayback)\//i.test(v.path)) return true;
  if (/(^|\.)google\.[a-z.]+$/.test(v.host) && /^\/(amp|translate)/i.test(v.path)) return true;
  return false;
}

/** Is this a short link (bit.ly, t.co, amzn.to...)? */
export function isShortLink(urlString) {
  const v = view(urlString);
  return v ? hostMatches(v.host, SHORTENERS) : false;
}

/** Does this address only send the visitor somewhere else (tracking or safety redirect)? */
export function isRedirector(urlString) {
  const v = view(urlString);
  if (!v) return false;
  if (hostMatches(v.host, REDIRECTORS)) return true;
  if (/(^|\.)google\.[a-z.]+$/.test(v.host) && /^\/(url|aclk|pagead)\/?$/i.test(v.path)) return true;
  if (/(^|\.)duckduckgo\.com$/.test(v.host) && /^\/l\/?$/i.test(v.path)) return true;
  for (const [key, value] of v.params.entries()) {
    if (REDIRECT_PARAMS.test(key) && URL_VALUE.test(value.trim())) return true;
  }
  return false;
}

/** Is this a file in a private space (a drive, a shared album, a transfer)? */
export function isPrivateFile(urlString) {
  const v = view(urlString);
  return v ? hostMatches(v.host, PRIVATE_FILES) : false;
}

/** Is this a picture file, or a host that only holds pictures (CDN, picture sharing)? */
export function isImageUrl(urlString) {
  const v = view(urlString);
  if (!v) return false;
  return hostMatches(v.host, IMAGE_HOSTS) || IMAGE_FILE.test(v.path);
}

/** Is this an adult, cam or dating site? */
export function isAdultOrDating(urlString) {
  const v = view(urlString);
  return v ? hostMatches(v.host, ADULT_AND_DATING) || ADULT_SUFFIX.test(v.host) : false;
}

// ---------- pages about a person ----------

// Pages of a person on sites that are not social networks as a whole.
const PROFILE_PATHS = [
  { host: /(^|\.)flickr\.com$/, path: /^\/(photos|people)\/[^/]+/i },
  { host: /(^|\.)(github|gitlab)\.com$/, path: /^\/[^/]+\/?$/ },
  { host: /(^|\.)soundcloud\.com$/, path: /^\/[^/]+/ },
  { host: /(^|\.)vimeo\.com$/, path: /^\/(?!\d)[^/]+\/?$/ },
  { host: /(^|\.)quora\.com$/, path: /^\/profile\// },
  { host: /(^|\.)strava\.com$/, path: /^\/(athletes|pros)\// },
  { host: /(^|\.)spotify\.com$/, path: /^\/user\// },
  { host: /(^|\.)ravelry\.com$/, path: /^\/people\// },
  { host: /(^|\.)tripadvisor\.[a-z.]+$/, path: /\/Profile\//i },
  { host: /(^|\.)yelp\.[a-z.]+$/, path: /^\/user_details/ },
  { host: /(^|\.)depop\.com$/, path: /^\/(?!products\/|search|category|explore|sell|sellers)[^/]+\/?$/ },
  { host: /(^|\.)zhihu\.com$/, path: /^\/people\// },
  { host: /(^|\.)google\.[a-z.]+$/, path: /^\/maps\/(contrib|reviews)(\/|$)/i },
  { host: /(^|\.)paypal\.com$/, path: /^\/(paypalme|paypal\.me)(\/|$)/i }
];

// Seller / member profile pages of marketplaces: they are about a person.
const MEMBER_PAGES = [
  { host: /(^|\.)ebay\.[a-z.]+$/, path: /^\/(usr|fdbk|mye|str)(\/|$)/i },
  { host: /(^|\.)vinted\.[a-z.]+$/, path: /^\/member(s)?(\/|$)/i },
  { host: /(^|\.)etsy\.com$/, path: /^\/people(\/|$)/i },
  { host: /(^|\.)amazon\.[a-z.]+$/, path: /^\/(gp\/(aw\/)?(pdp\/)?profile|gp\/cdp\/member-reviews|gp\/registry|gp\/wishlist|gp\/aag|gp\/seller|gp\/yourstore|hz\/wishlist|wishlist|registry|baby-reg|gift-list|shop|sp)(\/|$)/i },
  { host: /(^|\.)leboncoin\.fr$/, path: /^\/(profil|pro)(\/|$)/i },
  { host: /(^|\.)(ebay-)?kleinanzeigen\.de$/, path: /^\/(s-bestandsliste|s-seller)/i },
  { host: /(^|\.)(marktplaats\.nl|2dehands\.be|2ememain\.be)$/, path: /^\/u(\/|$)/i },
  { host: /(^|\.)wallapop\.com$/, path: /^\/(app\/)?user(\/|$)/i },
  { host: /(^|\.)subito\.it$/, path: /^\/utente(\/|$)/i },
  { host: /(^|\.)olx\.[a-z.]+$/, path: /^\/(profil|d\/uzytkownik|d\/profil)(\/|$)/i },
  { host: /(^|\.)allegro\.pl$/, path: /^\/uzytkownik(\/|$)/i },
  { host: /(^|\.)poshmark\.[a-z.]+$/, path: /^\/closet(\/|$)/i },
  { host: /(^|\.)mercari\.com$/, path: /^\/u(\/|$)/i },
  { host: /(^|\.)gumtree\.[a-z.]+$/, path: /^\/(user|s-seller|seller)(\/|$)/i },
  { host: /(^|\.)offerup\.com$/, path: /^\/profile(\/|$)/i },
  { host: /(^|\.)tradera\.com$/, path: /^\/(profile|member)(\/|$)/i },
  { host: /(^|\.)airbnb\.[a-z.]+$/, path: /^\/users(\/|$)/i },
  // Mercado Libre: "perfil." and "vendedor." sub-domains are the pages of sellers
  { host: /^(perfil|vendedor|vendedores)\.(mercadolibre|mercadolivre)\.[a-z.]+$/, path: /.*/ }
];

// First segment of a path that, on almost any site, leads to a person. Checked after the language prefix.
const PROFILE_SEGMENTS = new Set([
  'user', 'users', 'u', 'usr', 'profile', 'profiles', 'profil', 'profils', 'perfil', 'perfiles', 'people', 'member', 'members',
  'membre', 'membres', 'miembro', 'utente', 'utenti', 'utilisateur', 'utilisateurs', 'benutzer', 'nutzer', 'gebruiker',
  'gebruikers', 'uzytkownik', 'użytkownik', 'usuario', 'usuarios', 'seller', 'sellers', 'vendeur', 'vendedor'
]);

// Parameters that name a seller: the page lists what one person sells.
const SELLER_PARAMS = new Set(['_ssn', 'seller', 'sellerid', 'seller_id', 'me', 'merchantid', 'userid', 'user_id']);

/**
 * Is this address a page about a person (profile, seller, member, people search)? Returns a reason or null:
 * 'social-profile' | 'person-page'. The list of sites is never complete (see the top of this file).
 */
export function personPageReason(urlString) {
  const v = view(urlString);
  if (!v) return null;
  const { host, path } = v;
  const first = (v.bare[0] || '').toLowerCase();

  if (hostMatches(host, STRICT_SOCIAL) || SOCIAL_HOST_PATTERNS.some((pattern) => pattern.test(host))) {
    // a Pinterest pin is a picture of an object, not a person
    if (/(^|\.)pinterest\.[a-z.]+$/.test(host)) return /^\/pin\//i.test(path) ? null : 'social-profile';
    return 'social-profile';
  }
  if (/(^|\.)medium\.com$/.test(host)) {
    // "someone.medium.com" is the page of one author; so is "medium.com/@someone"
    return host !== 'medium.com' && host !== 'www.medium.com' ? 'social-profile' : (/^\/@/.test(path) ? 'social-profile' : null);
  }
  if (hostMatches(host, FACEBOOK)) {
    return /^\/marketplace\/item\/\d+/i.test(path) ? null : 'social-profile';
  }
  if (hostMatches(host, LINKEDIN)) {
    return /^\/(company|showcase|school)\//i.test(path) ? null : 'social-profile';
  }
  if (hostMatches(host, YOUTUBE)) {
    if (host.endsWith('youtu.be')) return path.length > 1 ? null : 'social-profile';
    // the exact page of a video or a playlist, nothing that only starts with the same letters
    return /^\/(watch|playlist)\/?$/i.test(path) || /^\/(shorts|embed|live)\/[^/]+\/?$/i.test(path) ? null : 'social-profile';
  }
  if (hostMatches(host, REDDIT)) {
    return /^\/(user|u)\//i.test(path) || /^\/r\/u_/i.test(path) ? 'social-profile' : null;
  }
  if (hostMatches(host, PEOPLE_SEARCH)) return 'person-page';
  for (const rule of PROFILE_PATHS) {
    if (rule.host.test(host) && rule.path.test(path)) return 'social-profile';
  }
  for (const rule of MEMBER_PAGES) {
    if (rule.host.test(host) && (rule.path.test(path) || rule.path.test(`/${v.bare.join('/')}`))) return 'person-page';
  }
  for (const key of v.params.keys()) {
    if (SELLER_PARAMS.has(key.toLowerCase()) && /(^|\.)(amazon|ebay)\.[a-z.]+$/.test(host)) return 'person-page';
  }
  // any other site: "/@name", "/user/x", "/profile/x", "/members/x"...
  if (path.startsWith('/@') || first.startsWith('@')) return 'social-profile';
  if (PROFILE_SEGMENTS.has(first) && v.bare.length > 1) return first === 'seller' || first === 'sellers' || first === 'vendeur' || first === 'vendedor' || first === 'member' || first === 'members' ? 'person-page' : 'social-profile';
  return null;
}

// ---------- search results ----------

// Parameters of a search (the same page with one of them is a list of results, not a product).
const SEARCH_PARAMS = new Set([
  'q', 'k', 'query', 'keyword', 'keywords', 'search', 'searchtext', 'search_text', 'searchterm', 'search_term', 'searchterms',
  'search_query', 'text', 'term', 'terms', 'string', '_nkw', 'st', 'wd', 'kw', 'qs', 'ss', 'p_q'
]);
// A path made of one of these words is a search page, with or without parameters.
// ("search", "searchresults", "search-results", "searchpage.jsp", "suche.html"; not "searchlight-torch")
const SEARCH_WORD = /^(?:search|suche|recherche|rechercher|buscar|busqueda|búsqueda|ricerca|szukaj|zoeken)(?:[-_]?(?:results?|page|pagina|ergebnisse|resultats|résultats|resultados|risultati|wyniki))?(?:\.[a-z]{2,4})?$/i;
const SEARCH_EXACT = new Set([
  'sch', 'cerca', 'busca', 'zoek', 'sok', 'sök', 'haku', 'etsi', 'ara', 'arama', 'kereses', 'hledat', 'poisk', 'results',
  'searchresults', 's-suchanfrage.html'
]);
// A path made of these words is a list of results when a search parameter comes with it.
const SEARCH_WEAK = new Set([
  's', 'w', 'q', 'l', 'listing', 'listings', 'catalog', 'catalogue', 'browse', 'listado', 'lista', 'oferty', 'annunci',
  'annunci-italia', 'products', 'items', 'shop', 'category', 'categories', 'c', 'market', 'marketplace', 'af'
]);

// Shops and sites with their own search or listing pages.
const SEARCH_RULES = [
  { host: /(^|\.)amazon\.[a-z.]+$/, path: /^\/(s|b|gp\/browse\.html|gp\/search)(\/|$)/i },
  { host: /(^|\.)ebay\.[a-z.]+$/, path: /^\/(sch|b|e)(\/|$)/i },
  { host: /(^|\.)etsy\.com$/, path: /^\/(c|market|search)(\/|$)/i },
  { host: /(^|\.)walmart\.[a-z.]+$/, path: /^\/(search|browse|cp|c)(\/|$)/i },
  { host: /(^|\.)aliexpress\.[a-z.]+$/, path: /(\/wholesale|^\/(w|af|popular|category|gcp)\/)/i },
  { host: /(^|\.)vinted\.[a-z.]+$/, path: /^\/catalog(\/|$)/i },
  { host: /^(listado|lista)\.(mercadolibre|mercadolivre)\.[a-z.]+$/, path: /.*/ },
  { host: /(^|\.)(ebay-)?kleinanzeigen\.de$/, path: /^\/s-(?!anzeige\/)/i },
  { host: /(^|\.)allegro\.[a-z.]+$/, path: /^\/(listing|kategoria)(\/|$)/i },
  { host: /(^|\.)olx\.[a-z.]+$/, path: /^\/(d\/)?(oferty|ads|anuncios|annunci)(\/|$)/i },
  { host: /(^|\.)subito\.it$/, path: /^\/annunci-/i },
  { host: /(^|\.)(marktplaats\.nl|2dehands\.be|2ememain\.be)$/, path: /^\/(q|l)(\/|$)/i },
  { host: /(^|\.)zalando\.[a-z.]+$/, path: /^\/catalog(ue)?(\/|$)/i },
  { host: /(^|\.)openstreetmap\.org$/, path: /^\/(search|geocoder|directions)/i }
];

function searchPageOnEngine(v) {
  const { host, path } = v;
  if (/(^|\.)google\.[a-z.]+$/.test(host)) {
    // the page of a person who wrote reviews is refused as a page about a person, not as a search
    if (/^\/maps\/(contrib|reviews)(\/|$)/i.test(path)) return false;
    // a place on Google Maps, a product of Google Shopping and a hotel page are real sources
    if (/^\/maps\/(place|@|d\/|embed)/i.test(path)) return false;
    if (/^\/(shopping\/product|travel)(\/|$)/i.test(path)) return /\/search/i.test(path);
    return true;
  }
  return true;
}

/**
 * Is this address a page of search results, or a search site? Search engines, image search, map
 * searches, and the search and listing pages of shops. A product page is never one.
 */
export function isSearchPage(urlString) {
  const v = view(urlString);
  if (!v) return false;
  if (SEARCH_ENGINE_HOST.test(v.host)) return searchPageOnEngine(v);
  const { host, path, params } = v;
  for (const rule of SEARCH_RULES) {
    if (rule.host.test(host) && (rule.path.test(path) || rule.path.test(`/${v.bare.join('/')}`))) return true;
  }
  const hasSearchParam = [...params.keys()].some((key) => SEARCH_PARAMS.has(key.toLowerCase()));
  const first = v.bare.slice(0, 3).map((segment) => segment.toLowerCase());
  if (first.some((segment) => SEARCH_WORD.test(segment) || SEARCH_EXACT.has(segment))) return true;
  if (hasSearchParam && (path === '/' || first.some((segment) => SEARCH_WEAK.has(segment)))) return true;
  return false;
}

// ---------- personal data inside an address ----------

const EMAIL_IN_URL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const PHONE_PARAM = /^(phone|tel|telephone|mobile|cell|whatsapp|msisdn|phone_?number)$/i;

/** Does the address carry an e-mail address, or a phone number in a parameter? */
export function hasPersonalDataInUrl(urlString) {
  const v = view(urlString);
  if (!v) return false;
  const text = safeDecode(`${v.url.pathname} ${[...v.params.entries()].map(([key, value]) => `${key}=${value}`).join(' ')}`);
  if (EMAIL_IN_URL.test(text)) return true;
  for (const [key, value] of v.params.entries()) {
    if (PHONE_PARAM.test(key) && value.replace(/\D/g, '').length >= 7) return true;
  }
  return false;
}

function isOfficial(host, officialHosts) {
  return hostMatches(host, officialHosts);
}

/**
 * Full check for a lead address.
 * ok:true  -> { url, host, domain }
 * ok:false -> { reason } with reason in: empty, too-long, multiple, invalid, scheme, private-host, credentials,
 *             private-file, mirror, image-file, short-link, redirector, search-page, adult, social-profile,
 *             person-page, personal-data, official
 * The order matters: what hides the real page comes first, then what is not a page of an object, then people.
 */
export function checkLeadUrl(input, options = {}) {
  const normalized = normalizeUrl(input);
  if (!normalized.ok) return normalized;
  const refuse = (reason) => ({ ok: false, reason, host: normalized.host });
  const address = normalized.url;
  if (isPrivateFile(address)) return refuse('private-file');
  if (isMirrorUrl(address)) return refuse('mirror');
  if (isImageUrl(address)) return refuse('image-file');
  if (isShortLink(address)) return refuse('short-link');
  if (isRedirector(address)) return refuse('redirector');
  if (isSearchPage(address)) return refuse('search-page');
  if (isAdultOrDating(address)) return refuse('adult');
  const person = personPageReason(address);
  if (person) return refuse(person);
  if (hasPersonalDataInUrl(address)) return refuse('personal-data');
  if (isOfficial(normalized.host, options.officialHosts || OFFICIAL_HOSTS)) return refuse('official');
  return normalized;
}
