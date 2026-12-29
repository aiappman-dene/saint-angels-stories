"""Mobile Chromium regression test for the real Capacitor assets. No customer data or network.
Usage: python3 scripts/test-localized-screens.py [public-directory-or-apk]
Requires Playwright and Chromium (CHROME_BIN may override the executable).
"""
import functools
import json
import os
import pathlib
import re
import shutil
import sys
import tempfile
import threading
import zipfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else 'public').resolve()
tmp = tempfile.TemporaryDirectory()
if root.suffix == '.apk':
    with zipfile.ZipFile(root) as archive:
        for name in archive.namelist():
            if name.startswith('assets/public/') and not name.endswith('/'):
                out = pathlib.Path(tmp.name, name.removeprefix('assets/public/'))
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(archive.read(name))
    root = pathlib.Path(tmp.name)

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass

server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}'
fixture = '''
const user = { uid: 'synthetic-household', email: 'parent@example.invalid', getIdToken: async ()=>'test-only' };
const auth = { currentUser: user };
const app = {};
export const getApps=()=>[app], initializeApp=()=>app, getApp=()=>app, getAuth=()=>auth, getFirestore=()=>({});
export const initializeAppCheck=()=>null, ReCaptchaEnterpriseProvider=class {}, CustomProvider=class {}, getToken=async()=>({token:'test-only'});
export const setPersistence=async()=>{}, browserLocalPersistence={}, EmailAuthProvider={},
 RecaptchaVerifier=class {}, signInWithPhoneNumber=async()=>({confirm:async()=>({user})}),
 signInWithEmailAndPassword=async()=>({user}),createUserWithEmailAndPassword=signInWithEmailAndPassword,
 reauthenticateWithCredential=async()=>{}, sendPasswordResetEmail=async()=>{}, signOut=async()=>{},
 onAuthStateChanged=(_,cb)=>{setTimeout(()=>cb(user),0);return ()=>{};};
const profile=window.fixtureProfile ||= { welcomeShown:true, language:localStorage.getItem('dt-lang')||'en-GB',
 isPremium:true, storiesRemaining:20, children:[{id:'fixture-hero',name:'Dimitrie',age:5,gender:'boy',interests:'dragons, dinosaurs, pirates, magic'}],library:JSON.parse(localStorage.getItem('qa-saved-stories')||'[]') };
export const doc=(...args)=>args, getDoc=async()=>({exists:()=>true,data:()=>profile}),
 updateDoc=async(ref,fields)=>Object.assign(profile,fields), setDoc=updateDoc,deleteDoc=async()=>{},
 enableIndexedDbPersistence=async()=>{},
 runTransaction=async(_,cb)=>cb({get:getDoc,update:updateDoc,set:setDoc,delete:deleteDoc}),
 collection=(...a)=>a,addDoc=async()=>({id:'fixture'}),query=(...a)=>a,where=(...a)=>a,
 orderBy=(...a)=>a,limit=n=>n,getDocs=async()=>({docs:[],empty:true,forEach:()=>{}}),serverTimestamp=()=>0,
 arrayUnion=(...a)=>a,arrayRemove=(...a)=>a,deleteField=()=>null;'''

locales = ['en-GB','ur','ja','es','fr','pt','de','it','zh-CN','ar','hi','en-US','ur']
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN') or shutil.which('chromium'), headless=True, args=['--no-sandbox'])
    ctx = browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,service_workers='block')
    ctx.add_init_script("localStorage.setItem('dt-consent','1');localStorage.setItem('dt-wizard-done','1');")
    calls=[]
    variants={'ur':{'title':'ستارہ اور ننھا مسافر','text':'Dimitrie نے ایک چھوٹا سا ستارہ دیکھا۔\n\nرات خاموش تھی۔'},
              'ja':{'title':'小さな星の旅','text':'Dimitrie は小さな星を見つけました。\n\n夜は静かでした。'}}
    def intercept(route):
        url=route.request.url
        if 'gstatic.com/firebasejs/' in url or '/vendor/firebase/10.12.5/firebase-' in url: return route.fulfill(content_type='text/javascript',body=fixture,headers={'Access-Control-Allow-Origin':'*'})
        if '/api/story/translate' in url and route.request.method=='POST':
            data=route.request.post_data_json;lang=data.get('language');calls.append(lang)
            if lang not in variants: return route.fulfill(status=503,body='{}')
            return route.fulfill(content_type='application/json',body=json.dumps({**variants[lang],'language':lang}),headers={'Access-Control-Allow-Origin':'*'})
        if '/api/' in url: return route.fulfill(content_type='application/json',body='{"teddies":20}',headers={'Access-Control-Allow-Origin':'*'})
        if url.startswith(base+'/'): return route.continue_()
        return route.abort()
    ctx.route('**/*',intercept)
    page=ctx.new_page(); errors=[]; page.on('pageerror',lambda err: errors.append(str(err)))
    page.goto(base,wait_until='domcontentloaded')
    try: page.wait_for_function("document.querySelector('#heroTitle')?.textContent.includes('Dimitrie')",timeout=15000)
    except Exception: print('Boot errors:',errors); raise
    def tab(name): page.locator(f'#bottomNav [data-arg="{name}"]').click(force=True)
    for lang in locales:
        tab('settings'); button = page.locator(f'#settingsLangGrid [data-lang="{lang}"]')
        button.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
        try:
            button.click(timeout=7000)
            page.wait_for_function('l=>document.documentElement.lang===l',arg=lang,timeout=5000)
        except Exception:
            print('Target:',lang,'Actual:',page.locator('html').get_attribute('lang'),'Errors:',errors,flush=True)
            raise
        assert page.locator('html').get_attribute('dir')==('rtl' if lang in ['ar','ur'] else 'ltr')
        settings=page.locator('#pageSettings').inner_text()
        if not lang.startswith('en'): assert 'Bedtime Reminders' not in settings and 'Story sensitivity' not in settings, (lang,settings)
        # Compare actual rendered button, heading, hint, input and ARIA labels, not just the catalog's key set.
        problems=page.evaluate('''async()=>{const {t}=await import('/modules/i18n.js');const issues=[];for(const e of document.querySelectorAll('#pageSettings [data-i18n],#pageSettings [data-i18n-ph],#pageSettings [data-i18n-aria]')){for(const [attribute,prop] of [['data-i18n','textContent'],['data-i18n-ph','placeholder'],['data-i18n-aria','ariaLabel']]) {const k=e.getAttribute(attribute);if(k && (t(k)===k || e[prop]!==t(k))) issues.push([k,e[prop],t(k)])}} return issues}''');assert not problems,(lang,problems)
        tab('home'); hero=page.locator('#heroTitle').inner_text(); cards=page.locator('#quickGrid').inner_text(); assert 'Dimitrie' in hero and '{{' not in hero,(lang,hero)
        assert page.locator('#quickGrid .story-mode-card').count()==4
        if not lang.startswith('en'):
            assert not re.search(r'stories are waiting|world is waiting',hero,re.I),(lang,hero)
            assert not re.search(r'Quick Dream|Family Stories|a short, gentle bedtime story|Calm and soothing',cards,re.I),(lang,cards)
            assert page.locator('#pageHome').get_by_role('button',name='Go',exact=True).count()==0,(lang,'Go')
        tab('library');empty=page.locator('#libraryList .library-empty');assert empty.locator('h2').inner_text() and empty.locator('button').inner_text()
        if not lang.startswith('en'):assert not re.search('No stories yet|Create their first story|Every magical adventure starts',empty.inner_text()),(lang,empty.inner_text())
        tab('children');assert page.locator('#pageChildren').get_by_text('Dimitrie',exact=True).count()
        if lang in ('ja','ur','hi','zh-CN','ar'):
            rendered=page.locator('#pageChildren').inner_text();assert not re.search(r'\b(dragons|dinosaurs|pirates|magic)\b',rendered,re.I),(lang,rendered)
        print('PASS switching actual settings, home, cards, library, and child profile:',lang,flush=True)
    page.reload(wait_until='domcontentloaded');page.wait_for_function("document.documentElement.lang==='ur' && document.querySelector('#heroTitle').textContent.includes('Dimitrie')")
    old={'id':'saved-example','childName':'Dimitrie','mode':'random','language':'en-GB','title':'The little star','text':'Dimitrie saw a small star.\n\nThe night was quiet.','savedAt':'2026-01-04T18:00:00Z'}
    page.evaluate("v=>localStorage.setItem('qa-saved-stories',JSON.stringify([v]))",old)
    page.reload(wait_until='domcontentloaded');page.wait_for_function("document.querySelector('#heroTitle').textContent.includes('Dimitrie')")
    tab('library');card=page.locator('#libraryList .story-book-title');page.wait_for_function("s=>document.querySelector('#libraryList .story-book-title')?.textContent===s",arg=variants['ur']['title'],timeout=15000)
    page.locator('#libraryList .story-book-read-btn').first.click()
    def check_reader(l):
        page.wait_for_function("s=>!document.querySelector('#readingMode').classList.contains('hidden') && document.querySelector('#readingTitle').textContent===s",arg=variants[l]['title'])
        text=page.locator('#readingText');page.wait_for_function("s=>document.querySelector('#readingText').textContent.includes(s)",arg=variants[l]['text'].split('\n\n')[-1]);assert text.get_attribute('lang')==l and 'The night was quiet' not in text.inner_text()
    check_reader('ur')
    page.evaluate("async()=>{const i=await import('/modules/i18n.js');i.setCurrentLanguage('ja')}");check_reader('ja')
    # Re-open offline with an already materialized locale variant. Refuse translations, not local assets.
    count=len(calls);page.route('**/api/story/translate',lambda r:r.abort());page.reload(wait_until='domcontentloaded');page.wait_for_function("document.querySelector('#heroTitle').textContent.includes('Dimitrie')");tab('library')
    page.locator('#libraryList .story-book-read-btn').first.click();check_reader('ja')
    assert calls.count('ur')==1 and calls.count('ja')==1 and len(calls)==count,calls
    assert page.evaluate("window.fixtureProfile.library[0].text")==old['text'], 'Saved original was overwritten'
    print('PASS English saved original → Urdu library/reader → Japanese open reader → cached Japanese on restart; original unchanged',flush=True)
    assert not errors,errors
    browser.close()
server.shutdown(); tmp.cleanup()
