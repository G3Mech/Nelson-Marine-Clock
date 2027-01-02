// Runs the real Google script (Code.gs, not in this repo) against an in-memory Sheet with a fake clock.
const fs=require('fs'),vm=require('vm'),crypto=require('crypto');
const CODE=process.env.CODE_GS||'/mnt/project-files/code-gs-changelist/Code.gs';
class Range{constructor(s,r,c,n=1,m=1){Object.assign(this,{s,r,c,n,m});}
 getValues(){const o=[];for(let i=0;i<this.n;i++){const a=[];for(let j=0;j<this.m;j++){const v=(this.s.d[this.r-1+i]||[])[this.c-1+j];a.push(v===undefined?'':v);}o.push(a);}return o;}
 getValue(){return this.getValues()[0][0];}
 setValues(v){v.forEach((a,i)=>a.forEach((x,j)=>this.s.put(this.r+i,this.c+j,x)));return this;}
 setValue(x){this.s.put(this.r,this.c,x);return this;}
 clearContent(){for(let i=0;i<this.n;i++)for(let j=0;j<this.m;j++)this.s.put(this.r+i,this.c+j,'');return this;}
 setNumberFormat(){return this;} setFontWeight(){return this;} setBackground(){return this;} setWrap(){return this;} setFontColor(){return this;} setDataValidation(){return this;}}
class Sheet{constructor(n){this.n=n;this.d=[];}
 put(r,c,x){while(this.d.length<r)this.d.push([]);this.d[r-1][c-1]=x===undefined||x===null?'':x;}
 getName(){return this.n;} getLastRow(){let i=this.d.length;while(i&&!this.d[i-1].some(x=>x!==''&&x!==undefined))i--;return i;}
 getLastColumn(){return Math.max(0,...this.d.map(r=>r.length));} getMaxRows(){return 1000;} getMaxColumns(){return 30;}
 getDataRange(){return new Range(this,1,1,Math.max(1,this.getLastRow()),Math.max(1,this.getLastColumn()));}
 getRange(r,c,n,m){return new Range(this,r,c,n,m);}
 appendRow(a){this.d.length=this.getLastRow();this.d.push(a.map(x=>x===undefined||x===null?'':x));return this;}
 deleteRow(r){this.d.splice(r-1,1);} setFrozenRows(){} clear(){this.d=[];} insertRowsAfter(){} deleteColumn(){} autoResizeColumns(){} setColumnWidth(){} hideSheet(){}}
function make(code=CODE){
 const sheets={},cache={},props={SERVER_KEY:'k'.repeat(64),ADMIN_KEY:'office'};let files=0;const file=()=>{const id='drive'+(++files);return{getId:()=>id,setSharing(){},setTrashed(){},getBlob:()=>({getContentType:()=>'image/jpeg',getBytes:()=>[1,2,3]})};};const folder={createFile:file,getFoldersByName:()=>({hasNext:()=>false}),createFolder:()=>folder};const clock={t:Date.UTC(2027,0,5,13)};
 const RD=Date;class FD extends RD{constructor(...a){a.length?super(...a):super(clock.t);} static now(){return clock.t;}}
 const SS={getSheetByName:n=>sheets[n]||null,insertSheet:n=>sheets[n]=new Sheet(n),getSheets:()=>Object.values(sheets)};
 const ctx={console:{log(){},warn(){},error(...a){ctx.__err.push(a.join(' '));}},__err:[],Date:FD,Math,JSON,Object,Array,String,Number,isNaN,parseInt,parseFloat,RegExp,Error,Set,Map,encodeURIComponent,
  SpreadsheetApp:{getActiveSpreadsheet:()=>SS,flush(){},getUi:()=>({})},
  LockService:{getScriptLock:()=>({waitLock(){},tryLock:()=>true,releaseLock(){},hasLock:()=>true})},
  CacheService:{getScriptCache:()=>({get:k=>{const e=cache[k];return e&&e.x>clock.t?e.v:null;},put:(k,v,s=600)=>{cache[k]={v:String(v),x:clock.t+s*1000};},getAll:()=>({}),putAll(){}})},
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]||null,setProperty(k,v){props[k]=v;},deleteProperty(k){delete props[k];}})},
  Utilities:{getUuid:()=>crypto.randomUUID(),formatDate:d=>new RD(d).toISOString(),sleep(){},newBlob:x=>x,gzip:x=>x,base64Encode:x=>Buffer.from(x).toString('base64'),base64Decode:x=>[...Buffer.from(x,'base64')]},
  ContentService:{createTextOutput:t=>({t,setMimeType(){return this;}}),MimeType:{JSON:1}},Logger:{log(){}},DriveApp:{Access:{},Permission:{},getFileById:file,getFoldersByName:()=>({hasNext:()=>false}),createFolder:()=>folder,getRootFolder:()=>folder},ScriptApp:{},MimeType:{},UrlFetchApp:{},HtmlService:{},Session:{}};
 vm.createContext(ctx);vm.runInContext(fs.readFileSync(code,'utf8'),ctx);ctx.createReadMeSheet_=()=>{};ctx.setup();
 const rows=n=>{const s=sheets[n];if(!s)return[];const[h,...r]=s.d;return r.filter(x=>x.some(y=>y!==''&&y!==undefined)).map(x=>Object.fromEntries(h.map((k,i)=>[k,x[i]===undefined?'':x[i]])));};
 const post=(body,at)=>{if(at)clock.t=at;return JSON.parse(ctx.doPost({postData:{contents:JSON.stringify(body)}}).t);};
 return{ctx,sheets,rows,post,clock,props,add:(n,o)=>{const s=sheets[n],h=s.d[0];s.appendRow(h.map(k=>o[k]===undefined?'':o[k]));}};
}
module.exports={make};
