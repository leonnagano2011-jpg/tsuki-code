// Reads and uses other apps on this Mac, with macOS's own built-in tools only:
// JavaScript for Automation (osascript) calling the accessibility API directly, mouse,
// keys and clipboard, and `open` to start apps. Nothing is installed.
// Forge needs Accessibility permission (System Settings → Privacy & Security),
// and macOS asks once before Forge can read windows through System Events.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import nodePath from "node:path";

const SCRIPT = String.raw`
ObjC.import("AppKit"); ObjC.import("CoreGraphics"); ObjC.import("Vision"); ObjC.import("ApplicationServices"); ObjC.import("CoreFoundation");
// macOS's accessibility API, called directly: a whole window is read in a fraction of a
// second (asking System Events for each part instead takes many seconds).
let AX=false;try{
 ObjC.bindFunction("CFArrayGetValueAtIndex",["void*",["void*","long"]]);ObjC.bindFunction("CFArrayGetCount",["long",["void*"]]);ObjC.bindFunction("CFGetTypeID",["unsigned long",["void*"]]);
 ObjC.bindFunction("AXUIElementCreateApplication",["void*",["int"]]);ObjC.bindFunction("AXUIElementCopyAttributeValue",["int",["void*","id","void**"]]);
 ObjC.bindFunction("AXUIElementCopyMultipleAttributeValues",["int",["void*","id","int","void**"]]);ObjC.bindFunction("AXUIElementSetAttributeValue",["int",["void*","id","id"]]);
 ObjC.bindFunction("AXUIElementPerformAction",["int",["void*","id"]]);ObjC.bindFunction("AXUIElementCopyActionNames",["int",["void*","void**"]]);
 ObjC.bindFunction("AXUIElementSetMessagingTimeout",["int",["void*","float"]]);AX=true}catch(e){}
// Reads the words in a picture with macOS's own text reader, each with its box
// (0 to 1, from the top left), so Marc can point at words exactly.
function ocr(path){const req=$.VNRecognizeTextRequest.alloc.init;req.recognitionLevel=0;req.usesLanguageCorrection=false;
 try{req.automaticallyDetectsLanguage=true}catch(e){}
 const h=$.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(path),$({}));h.performRequestsError($([req]),null);
 const res=req.results;const out=[];const box=(b)=>({x:+b.origin.x.toFixed(4),y:+(1-b.origin.y-b.size.height).toFixed(4),w:+b.size.width.toFixed(4),h:+b.size.height.toFixed(4)});
 for(let i=0;i<res.count&&out.length<400;i++){const c=res.objectAtIndex(i).topCandidates(1).objectAtIndex(0);const t=ObjC.unwrap(c.string);const words=[];let re=/\S+/g,m;
  while((m=re.exec(t))){try{const r=c.boundingBoxForRangeError($.NSMakeRange(m.index,m[0].length),null);if(r)words.push({t:m[0],...box(r.boundingBox)})}catch(e){}}
  out.push({t:t,...box(res.objectAtIndex(i).boundingBox),words:words})}
 return out}
function sess(){try{return ObjC.deepUnwrap(ObjC.castRefToObject($.CGSessionCopyCurrentDictionary()))||{}}catch(e){return {}}}
function front(){const a=$.NSWorkspace.sharedWorkspace.frontmostApplication;if(!a||!a.localizedName)return{name:"",id:"",pid:0};return{name:ObjC.unwrap(a.localizedName)||"",id:ObjC.unwrap(a.bundleIdentifier)||"",pid:a.processIdentifier}}
function find(name){const apps=ObjC.unwrap($.NSWorkspace.sharedWorkspace.runningApplications);for(const a of apps){if((ObjC.unwrap(a.localizedName)||"").toLowerCase()===name.toLowerCase()&&Number(a.activationPolicy)===0)return a}return null}
const KEYS={a:0,s:1,d:2,f:3,h:4,g:5,z:6,x:7,c:8,v:9,b:11,q:12,w:13,e:14,r:15,y:16,t:17,"1":18,"2":19,"3":20,"4":21,"6":22,"5":23,"=":24,"9":25,"7":26,"-":27,"8":28,"0":29,"]":30,o:31,u:32,"[":33,i:34,p:35,return:36,l:37,j:38,"'":39,k:40,";":41,"\\":42,",":43,"/":44,n:45,m:46,".":47,tab:48,space:49,"\x60":50,backspace:51,enter:76,delete:117,home:115,end:119,page_up:116,page_down:121,left:123,right:124,down:125,up:126};
const FLAGS={cmd:0x100000,shift:0x20000,alt:0x80000,ctrl:0x40000};
function key(k,mods){const code=KEYS[k];if(code===undefined)throw new Error("unknown key");let f=0;for(const m of mods)f|=FLAGS[m];
 for(const down of [true,false]){const e=$.CGEventCreateKeyboardEvent(null,code,down);$.CGEventSetFlags(e,f);$.CGEventPost(0,e);delay(0.02)}}
function mouse(type,x,y,clicks,btn){const e=$.CGEventCreateMouseEvent(null,type,{x:x,y:y},btn||0);if(clicks)$.CGEventSetIntegerValueField(e,1,clicks);$.CGEventPost(0,e)}
function ease(t){return t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2}
// Moves along a smooth, eased path, about 60 times a second, so the pointer glides.
function path(type,fx,fy,x,y,ms){const n=Math.max(6,Math.round(ms/16));for(let i=1;i<=n;i++){const k=ease(i/n);mouse(type,fx+(x-fx)*k,fy+(y-fy)*k);delay(ms/1000/n)}}
function here(){const p=$.CGEventGetLocation($.CGEventCreate(null));return{x:p.x,y:p.y}}
function list(v,n){return Array.isArray(v)?v:new Array(n).fill(null)}
function get(k,prop,n){try{return list(k[prop](),n)}catch(e){return new Array(n).fill(null)}}
const SHOW=new Set(["AXButton","AXTextField","AXTextArea","AXComboBox","AXSearchField","AXCheckBox","AXRadioButton","AXPopUpButton","AXMenuButton","AXLink","AXTab","AXSlider","AXIncrementor","AXDisclosureTriangle","AXMenuItem","AXCell","AXRow","AXStaticText","AXImage","AXHeading","AXSwitch","AXToggle","AXColorWell","AXDateField"]);
// The window the user works in: the main one, not an invisible leftover dialog
// (TextEdit keeps one), then the focused one, then the biggest normal window.
function mainWindow(p){let ws;try{ws=p.windows;if(!ws.length)return null}catch(e){return null}
 try{const f=p.attributes.byName("AXFocusedWindow").value();if(f&&f.size()[0]>60)return f}catch(e){}
 let best=null,area=0;for(let i=0;i<ws.length;i++){const w=ws[i];let main=false,sub="",sz=[0,0];try{main=w.attributes.byName("AXMain").value()===true}catch(e){}try{sub=w.subrole()}catch(e){}try{sz=w.size()}catch(e){}
  if(main&&sz[0]>60)return w;const a=sz[0]*sz[1]*(sub==="AXStandardWindow"?4:1);if(a>area){area=a;best=w}}
 return best}
function win(name){try{const w=mainWindow(Application("System Events").processes.byName(name));if(!w)return null;const pos=w.position(),size=w.size();return{x:pos[0],y:pos[1],w:size[0],h:size[1]}}catch(e){return null}}
function readSE(name){const t0=Date.now();const p=Application("System Events").processes.byName(name);let w;
 try{p.attributes.byName("AXManualAccessibility").value=true}catch(e){} // apps built like Chrome then list what's inside their pages
 w=mainWindow(p);if(!w)return{title:"",window:null,elements:[]};
 let title="";try{title=w.name()||""}catch(e){}let win=null;try{const pos=w.position(),size=w.size();win={x:pos[0],y:pos[1],w:size[0],h:size[1]}}catch(e){}
 const out=[];let more=false;
 const walk=(el,depth)=>{if(depth>30)return;if(out.length>=250||Date.now()-t0>7000){more=true;return}const k=el.uiElements;let roles;try{roles=k.role()}catch(e){return}const n=roles.length;if(!n)return;
  const sub=get(k,"subrole",n),names=get(k,"name",n),descs=get(k,"description",n),vals=get(k,"value",n),pos=get(k,"position",n),size=get(k,"size",n),en=get(k,"enabled",n),foc=get(k,"focused",n);
  for(let i=0;i<n;i++){if(out.length>=250){more=true;return}const r=roles[i];const ps=pos[i],sz=size[i];
   if(SHOW.has(r)&&ps&&sz&&sz[0]>0&&sz[1]>0){let v=vals[i];if(v!==null&&typeof v!=="string")v=typeof v==="number"||typeof v==="boolean"?String(v):null;
    const label=String(names[i]||descs[i]||(r==="AXStaticText"?v:"")||"").slice(0,200);
    if(r!=="AXStaticText"||label.trim())out.push({n:out.length+1,role:r,subrole:sub[i]||"",label:label,value:r==="AXStaticText"?"":(v||"").slice(0,300),x:ps[0],y:ps[1],w:sz[0],h:sz[1],cx:Math.round(ps[0]+sz[0]/2),cy:Math.round(ps[1]+sz[1]/2),enabled:en[i]!==false,focused:foc[i]===true})}
   walk(k[i],depth+1)}};
 walk(w,0);return{title:title,window:win,elements:out,more:more}}
let TID=null;
function cv(v){let t;try{if(!v)return null;t=$.CFGetTypeID(v)}catch(e){return null}
 if(t===TID.str||t===TID.num||t===TID.bool){const u=ObjC.unwrap(ObjC.castRefToObject(v));return u}
 if(t===TID.axv){const d=ObjC.unwrap(ObjC.castRefToObject(v).description);const m=d.match(/[xw]:(-?[\d.]+) [yh]:(-?[\d.]+)/);return m?[+m[1],+m[2]]:null}
 if(t===TID.arr)return {list:v};return null}
function one(el,a){const r=Ref();return $.AXUIElementCopyAttributeValue(el,$(a),r)===0?r[0]:null}
function each(arr){const o=[];if(!arr)return o;const n=$.CFArrayGetCount(arr);for(let i=0;i<n;i++)o.push($.CFArrayGetValueAtIndex(arr,i));return o}
function frameOf(el){const p=cv(one(el,"AXPosition")),s=cv(one(el,"AXSize"));return p&&s?{x:p[0],y:p[1],w:s[0],h:s[1]}:null}
const NAMES=["AXRole","AXSubrole","AXTitle","AXDescription","AXValue","AXPosition","AXSize","AXEnabled","AXFocused","AXSelected","AXChildren","AXHelp","AXExpanded","AXMenuItemCmdChar","AXMenuItemCmdModifiers","AXMenuItemMarkChar","AXHasPopup","AXDefaultButton","AXCancelButton"];
const MODS=(m)=>(m&4?"ctrl+":"")+(m&2?"alt+":"")+(m&1?"shift+":"")+(m&8?"":"cmd+");
const CLIP=new Set(["AXScrollArea","AXWebArea","AXList","AXTable","AXOutline","AXBrowser"]);
const meets=(a,b)=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;
const cut=(a,b)=>{const x=Math.max(a.x,b.x),y=Math.max(a.y,b.y);return{x:x,y:y,w:Math.max(0,Math.min(a.x+a.w,b.x+b.w)-x),h:Math.max(0,Math.min(a.y+a.h,b.y+b.h)-y)}};
const truthy=(v)=>v===true||v===1;
// Reads the window the user works in (the focused one, else the main one, else the biggest),
// only the parts that are really visible, plus open menus, and what's going on: other windows
// and dialogs, sheets, popovers, where the typing focus is, and anything still loading.
function axRead(name,keep){const t0=Date.now();
 if(!TID)TID={str:$.CFStringGetTypeID(),num:$.CFNumberGetTypeID(),bool:$.CFBooleanGetTypeID(),arr:$.CFArrayGetTypeID(),axv:$.AXValueGetTypeID()};
 const ra=find(name);if(!ra)return{title:"",window:null,elements:[],status:{}};
 const app=$.AXUIElementCreateApplication(ra.processIdentifier);
 try{$.AXUIElementSetAttributeValue(app,$("AXManualAccessibility"),$.NSNumber.numberWithBool(true))}catch(e){}
 const wins=each(one(app,"AXWindows")).map(el=>{const f=frameOf(el);return{el:el,f:f,title:String(cv(one(el,"AXTitle"))||""),sub:String(cv(one(el,"AXSubrole"))||""),main:truthy(cv(one(el,"AXMain"))),min:truthy(cv(one(el,"AXMinimized")))}}).filter(w=>w.f&&w.f.w>0&&!w.min);
 let w=null;const fw=one(app,"AXFocusedWindow");if(fw){const f=frameOf(fw);if(f&&f.w>60)w={el:fw,f:f,title:String(cv(one(fw,"AXTitle"))||""),sub:String(cv(one(fw,"AXSubrole"))||"")}}
 if(!w)w=wins.find(x=>x.main&&x.f.w>60)||null;
 if(!w){let area=0;for(const x of wins){const a=x.f.w*x.f.h*(x.sub==="AXStandardWindow"?4:1);if(a>area){area=a;w=x}}}
 const st={windows:wins.filter(x=>!(w&&x.f.x===w.f.x&&x.f.y===w.f.y&&x.f.w===w.f.w&&x.f.h===w.f.h&&x.title===w.title)&&x.f.w>60&&x.f.h>40).slice(0,6).map(x=>({title:x.title.slice(0,80),kind:x.sub.replace(/^AX/,"")})),busy:0,progress:[],sheets:[],dialogs:[],popovers:0,menus:0,windowKind:w?w.sub.replace(/^AX/,""):""};
 // where the typing focus is
 try{const fe=one(app,"AXFocusedUIElement");if(fe){const r=String(cv(one(fe,"AXRole"))||"");const sub=String(cv(one(fe,"AXSubrole"))||"");let v=sub==="AXSecureTextField"?"":cv(one(fe,"AXValue"));if(typeof v!=="string")v="";const lab=String(cv(one(fe,"AXTitle"))||cv(one(fe,"AXDescription"))||cv(one(fe,"AXPlaceholderValue"))||"");st.focus={role:r,subrole:sub,label:lab.slice(0,120),value:v.slice(0,120)}}}catch(e){}
 if(!w)return{title:"",window:null,elements:[],status:st};
 const out=[],refs=[];let more=false;const NS=$(NAMES);const LIMIT=400;
 const special=[];
 const keyBtn=(el,a,kind)=>{const b=one(el,a);if(b){const f=frameOf(b);if(f)special.push({f:f,kind:kind})}};
 const walk=(el,depth,clip,layer)=>{if(depth>40)return;if(out.length>=LIMIT||Date.now()-t0>4000){more=true;return}
  // all at once when the app allows it (most do), else one by one (web pages in Chromium apps)
  const q=Ref();let g;if($.AXUIElementCopyMultipleAttributeValues(el,NS,0,q)===0){const A=q[0];g=(i)=>cv($.CFArrayGetValueAtIndex(A,i))}else{const memo={};g=(i)=>i in memo?memo[i]:(memo[i]=cv(one(el,NAMES[i])))}
  const r=g(0);if(typeof r!=="string")return;const ps=g(5),sz=g(6);const f=ps&&sz?{x:ps[0],y:ps[1],w:sz[0],h:sz[1]}:null;
  if(r==="AXSheet"||r==="AXPopover"){clip=f||clip;layer=r==="AXSheet"?"sheet":"popover";if(r==="AXSheet"){st.sheets.push(String(g(2)||g(3)||"").slice(0,80));keyBtn(el,"AXDefaultButton","default");keyBtn(el,"AXCancelButton","cancel")}else st.popovers++}
  else if(f&&f.w>0&&f.h>0&&depth>0&&!meets(f,clip))return; // scrolled out of view
  if(r==="AXBusyIndicator")st.busy++;
  if(/^AX(Application)?(Alert)?Dialog$/.test(String(g(1)||""))&&depth>0){st.dialogs.push(String(g(2)||g(3)||"").slice(0,80));layer="dialog"} // a dialog inside a web page
  if(r==="AXProgressIndicator"){const v=g(4);st.progress.push(typeof v==="number"?v:null)}
  if(SHOW.has(r)&&f&&f.w>0&&f.h>0){const cx=f.x+f.w/2,cy=f.y+f.h/2;const vis=cut(f,clip);
   if(cx>=clip.x&&cx<=clip.x+clip.w&&cy>=clip.y&&cy<=clip.y+clip.h&&vis.w>=4&&vis.h>=4){let v=g(4);if(v!==null&&typeof v!=="string")v=typeof v==="number"||typeof v==="boolean"?String(v):null;
    const sub=String(g(1)||"");if(sub==="AXSecureTextField")v="";const label=String(g(2)||g(3)||(r==="AXStaticText"?v:"")||"").slice(0,200);
    if(r!=="AXStaticText"||label.trim()){const en=g(7);const e={n:out.length+1,role:r,subrole:sub,label:label,value:r==="AXStaticText"?"":(v||"").slice(0,300),x:f.x,y:f.y,w:f.w,h:f.h,cx:Math.round(cx),cy:Math.round(cy),enabled:en!==false&&en!==0,focused:truthy(g(8)),selected:truthy(g(9))};
     if(r!=="AXStaticText"&&r!=="AXHeading"){const help=g(11);if(typeof help==="string"&&help.trim()&&help.trim()!==label.trim())e.help=help.trim().slice(0,160);
      const ex=g(12);if(ex===true||ex===false||ex===0||ex===1)e.expanded=truthy(ex);
      if(r==="AXMenuItem"){const ch=g(13);if(typeof ch==="string"&&/^[\x21-\x7e]$/.test(ch)){const m=g(14);e.keys=MODS(typeof m==="number"?m:0)+ch.toLowerCase()}const mk=g(15);if(typeof mk==="string"&&mk.trim())e.ticked=true;const kids=g(10);if(kids&&kids.list&&$.CFArrayGetCount(kids.list)>0)e.submenu=true}
      const hp=g(16);if(hp===true||hp===1||(typeof hp==="string"&&hp&&hp!=="false"))e.popup=true}
     if(layer)e.layer=layer;out.push(e);if(keep)refs.push(el)}}}
  const k=g(10);if(!k)return;const inner=CLIP.has(r)&&f&&f.w>0&&f.h>0?cut(clip,f):clip;
  // long tables and lists: only the rows in view (and the column headings), not thousands of hidden ones
  if(r==="AXTable"||r==="AXOutline"){const vr=cv(one(el,"AXVisibleRows"));if(vr&&vr.list){const head=one(el,"AXHeader");for(const x of each(vr.list).concat(head?[head]:[]))walk(x,depth+1,inner,layer);return}}
  const kids=k.list;
  for(const x of each(kids))walk(x,depth+1,inner,layer)};
 keyBtn(w.el,"AXDefaultButton","default");keyBtn(w.el,"AXCancelButton","cancel");
 walk(w.el,0,w.f,/dialog|sheet/i.test(w.sub)?"dialog":"");
 // menus open on top (such as after a right-click) belong to the app, not the window
 for(const x of each(cv(one(app,"AXChildren"))?.list||null)){if(cv(one(x,"AXRole"))==="AXMenu"){st.menus++;walk(x,1,{x:-1e5,y:-1e5,w:2e5,h:2e5},"menu")}}
 // Return and Esc press these
 for(const b of special){const e=out.find(o=>o.role==="AXButton"&&Math.abs(o.x-b.f.x)<2&&Math.abs(o.y-b.f.y)<2&&Math.abs(o.w-b.f.w)<2);if(e)e[b.kind]=true}
 return{title:w.title,window:w.f,elements:out,more:more,status:st,ms:Date.now()-t0,refs:keep?refs:undefined}}
function read(name){if(AX){try{return axRead(name,false)}catch(e){}}return readSE(name)}
// Presses a button the way the app's own accessibility does (not with the mouse), so it
// works even if something covers it. Finds it again by kind, name and place first.
function press(name,m){if(!AX)return{pressed:false,why:"not available"};const r=axRead(name,true);let best=-1,dist=1e9;
 r.elements.forEach((e,i)=>{if(e.role!==m.role||(e.label!==m.label&&!(e.role==="AXMenuItem"&&!e.label&&e.value===m.label)))return;const d=Math.hypot(e.cx-m.x,e.cy-m.y);if(d<40&&d<dist){dist=d;best=i}});
 if(best<0)return{pressed:false,why:"not found"};const el=r.refs[best];const an=Ref();
 if($.AXUIElementCopyActionNames(el,an)!==0)return{pressed:false,why:"no actions"};const names=each(an[0]).map(x=>ObjC.unwrap(ObjC.castRefToObject(x)));
 if(names.indexOf("AXPress")<0)return{pressed:false,why:"can't be pressed"};const e=$.AXUIElementPerformAction(el,$("AXPress"));return{pressed:e===0,why:e===0?"":"error "+e}}
// Draws numbered boxes on a picture (boxes are 0 to 1 of the picture, from the top left).
// Each label goes above its box, else beside it, else just inside its corner.
function marks(a){const img=$.NSImage.alloc.initWithContentsOfFile($(a.path));if(!img||img.isNil())throw new Error("no picture");
 // Screenshots come in colour formats macOS can't draw on, so copy into a plain RGBA picture first, in pixels.
 const src=$.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation);const W=Number(src.pixelsWide),H=Number(src.pixelsHigh);const s=Math.max(1,Math.min(W,H)/800);
 const rep=$.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null,W,H,8,4,true,false,$.NSDeviceRGBColorSpace,0,0);rep.size=$.NSMakeSize(W,H);
 const gc=$.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);if(!gc||gc.isNil())throw new Error("can't draw");
 $.NSGraphicsContext.saveGraphicsState;$.NSGraphicsContext.setCurrentContext(gc);src.drawInRect($.NSMakeRect(0,0,W,H));
 const cols=[[0.86,0.1,0.1],[0.05,0.35,0.9],[0.0,0.55,0.2],[0.65,0.1,0.75],[0.9,0.45,0.0]];const taken=a.boxes.map(b=>({x:b.x*W,y:b.y*H,w:b.w*W,h:b.h*H}));
 const font=$.NSFont.boldSystemFontOfSize(Math.round(11*s));
 a.boxes.forEach((b,bi)=>{const c=cols[b.n%cols.length];const col=$.NSColor.colorWithSRGBRedGreenBlueAlpha(c[0],c[1],c[2],1);
  const x=b.x*W,y=b.y*H,w=b.w*W,h=b.h*H;col.setStroke;const p=$.NSBezierPath.bezierPathWithRect($.NSMakeRect(x,H-y-h,w,h));p.lineWidth=1.5*s;p.stroke;
  const t=$(String(b.n));const d=$.NSMutableDictionary.dictionary;d.setObjectForKey(font,$.NSFontAttributeName);d.setObjectForKey($.NSColor.whiteColor,$.NSForegroundColorAttributeName);
  const ts=t.sizeWithAttributes(d);const lw=ts.width+4*s,lh=ts.height;
  const hit=(r,inside)=>r.x<0||r.y<0||r.x+r.w>W||r.y+r.h>H||taken.some((o,oi)=>(!inside||oi!==bi)&&r.x<o.x+o.w&&o.x<r.x+r.w&&r.y<o.y+o.h&&o.y<r.y+r.h);
  const tries=[[x,y-lh],[x-lw,y],[x+w,y],[x,y,1],[x,y+h]].map(v=>({x:v[0],y:v[1],w:lw,h:lh,inside:v[2]}));
  const spot=tries.find(r=>!hit(r,r.inside))||{x:Math.max(0,Math.min(x,W-lw)),y:Math.max(0,y),w:lw,h:lh};taken.push(spot);
  col.setFill;$.NSBezierPath.fillRect($.NSMakeRect(spot.x,H-spot.y-lh,lw,lh));t.drawAtPointWithAttributes($.NSMakePoint(spot.x+2*s,H-spot.y-lh),d)});
 $.NSGraphicsContext.restoreGraphicsState;
 const data=rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG,$({}));return !!data.writeToFileAtomically($(a.out),true)}
function run(argv){const a=JSON.parse(argv[0]);
 if(a.op==="locked"){const s=sess();return JSON.stringify(!!s.CGSSessionScreenIsLocked||front().id==="com.apple.loginwindow")}
 if(a.op==="secure"){const s=sess();return JSON.stringify(!!s.CGSSessionScreenIsLocked||!!s.kCGSSessionSecureInputPID)}
 if(a.op==="front")return JSON.stringify(front());
 if(a.op==="activate"){const app=find(a.name);if(app){app.activateWithOptions(3);delay(0.4)}return JSON.stringify(!!app)}
 if(a.op==="read")return JSON.stringify(read(a.name));
 if(a.op==="press")return JSON.stringify(press(a.name,a.match));
 if(a.op==="marks")return JSON.stringify(marks(a));
 if(a.op==="pointer"){const p=$.CGEventGetLocation($.CGEventCreate(null));return JSON.stringify({x:p.x,y:p.y})}
 if(a.op==="window")return JSON.stringify(win(a.name));
 if(a.op==="ocr")return JSON.stringify(ocr(a.path));
 if(a.op==="glide"){const p=here();path(5,p.x,p.y,a.x,a.y,a.ms||0);return "true"}
 if(a.op==="click"){const right=a.button==="right";const[dn,up]=right?[3,4]:[1,2];mouse(5,a.x,a.y);delay(0.08);
  for(let c=1;c<=(a.count||1);c++){mouse(dn,a.x,a.y,c,right?1:0);delay(0.05);mouse(up,a.x,a.y,c,right?1:0);delay(0.07)}delay(0.2);return "true"}
 if(a.op==="drag"){mouse(5,a.x1,a.y1);delay(0.1);mouse(1,a.x1,a.y1,1);delay(0.15);path(6,a.x1,a.y1,a.x2,a.y2,a.ms||600);delay(0.15);mouse(2,a.x2,a.y2,1);delay(0.25);return "true"}
 if(a.op==="scroll"){mouse(5,a.x,a.y);delay(0.05);const steps=Math.min(20,Math.max(1,Math.abs(a.amount)));for(let i=0;i<steps;i++){const e=$.CGEventCreateScrollWheelEvent2(null,0,2,a.dy?Math.sign(a.dy)*-3:0,a.dx?Math.sign(a.dx)*-3:0,0);$.CGEventPost(0,e);delay(0.03)}delay(0.25);return "true"}
 if(a.op==="key"){key(a.key,a.mods);delay(0.2);return "true"}
 if(a.op==="type"){const pb=$.NSPasteboard.generalPasteboard;const saved=[];const items=pb.pasteboardItems;
  for(let i=0;i<items.count;i++){const it=items.objectAtIndex(i);const ts=it.types;const e=[];for(let j=0;j<ts.count;j++){const t=ts.objectAtIndex(j);const d=it.dataForType(t);if(d)e.push([t,d])}saved.push(e)}
  pb.clearContents;const ni=$.NSPasteboardItem.alloc.init;ni.setStringForType($(a.text),$("public.utf8-plain-text"));ni.setStringForType($(""),$("org.nspasteboard.ConcealedType"));ni.setStringForType($(""),$("org.nspasteboard.TransientType"));pb.writeObjects($([ni]));
  delay(0.05);key("v",["cmd"]);delay(0.35);
  pb.clearContents;if(saved.length){const back=saved.map(e=>{const it=$.NSPasteboardItem.alloc.init;for(const[t,d]of e)it.setDataForType(d,t);return it});pb.writeObjects($(back))}
  return "true"}
 throw new Error("unknown op")}
`;

function osa(args, timeout = 15_000) {
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/osascript", ["-l", "JavaScript", "-e", SCRIPT, JSON.stringify(args)], { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message).trim().split("\n").pop()));
      try {
        resolve(JSON.parse(stdout.trim() || "null"));
      } catch {
        reject(new Error("unexpected answer from macOS"));
      }
    });
  });
}

export const macDriver = {
  locked: () => osa({ op: "locked" }).catch(() => true),
  secureInput: () => osa({ op: "secure" }).catch(() => true), // unsure counts as yes
  front: () => osa({ op: "front" }),
  activate: (name) => osa({ op: "activate", name }),
  read: (name) => osa({ op: "read", name }, 20_000).then(nameFromValue),
  // Presses a button through accessibility; { pressed: false } means "use the mouse instead".
  press: (name, match) => osa({ op: "press", name, match }, 10_000).catch(() => ({ pressed: false })),
  pointer: () => osa({ op: "pointer" }),
  click: (x, y, { count = 1, button = "left" } = {}) => osa({ op: "click", x: Math.round(x), y: Math.round(y), count, button }),
  glide: (x, y, ms) => osa({ op: "glide", x: Math.round(x), y: Math.round(y), ms: Math.round(ms) }),
  drag: (x1, y1, x2, y2, ms = 700) => osa({ op: "drag", x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2), ms }),
  scroll: (x, y, dy, dx = 0) => osa({ op: "scroll", x: Math.round(x), y: Math.round(y), dy: Math.sign(dy), dx: Math.sign(dx), amount: Math.max(Math.abs(dy), Math.abs(dx)) }),
  window: (name) => osa({ op: "window", name }),
  // A picture of part of the screen (in points), as a JPEG no wider than 1280,
  // with the words in it and where they are.
  // With marks, numbered boxes are drawn on it (0 to 1 of the picture), for the seeing model.
  shot: (b, marks) => shot(b, marks),
  key: (key, mods = []) => osa({ op: "key", key, mods }),
  type: (text) => osa({ op: "type", text }),
  // Opens an app, or one of the user's files in that app (always a full path, so never read as an option).
  open: (name, file) =>
    new Promise((resolve, reject) => {
      execFile("/usr/bin/open", ["-a", name, ...(file ? [file] : [])], { timeout: 20_000 }, (err) => (err ? reject(err) : setTimeout(resolve, file ? 1500 : 900)));
    }),
};

// The choices in a web page's drop-down list keep their words in the value, not the name
// (a "PNG" choice reads as an unnamed menu item), so use the value as the name.
function nameFromValue(snap) {
  for (const e of snap?.elements || []) if (e.role === "AXMenuItem" && !e.label && typeof e.value === "string" && e.value.trim()) e.label = e.value.slice(0, 200);
  return snap;
}

const run = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, { timeout: 20_000 }, (err) => (err ? reject(err) : resolve())));
async function shot(b, marks) {
  const dir = await fs.mkdtemp(nodePath.join(os.tmpdir(), "forge-see-"));
  try {
    const file = nodePath.join(dir, "screen.png");
    await run("/usr/sbin/screencapture", ["-x", "-t", "png", "-R", [b.x, b.y, b.w, b.h].map(Math.round).join(","), file]);
    const text = await osa({ op: "ocr", path: file }, 30_000).catch(() => []);
    let pic = file;
    if (marks?.length) {
      const marked = nodePath.join(dir, "marked.png");
      if (await osa({ op: "marks", path: file, out: marked, boxes: marks }, 20_000).catch((e) => { if (process.env.FORGE_DEBUG_MARKS) console.error("marks failed:", e.message); return false; })) pic = marked;
    }
    const small = nodePath.join(dir, "small.jpg");
    await run("/usr/bin/sips", ["-s", "format", "jpeg", ...(Math.max(b.w, b.h) > 1280 ? ["-Z", "1280"] : []), pic, "--out", small]);
    return { image: (await fs.readFile(small)).toString("base64"), text };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
