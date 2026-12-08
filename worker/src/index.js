const MAX_SIZE=500*1024*1024;
const ALLOWED=new Set(["zip","7z","rar","tar","gz","html","htm","apk","aab","exe","msi","dmg","appimage","jar","wasm","iso","pdf"]);
const cors={ "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Methods":"POST,OPTIONS","Access-Control-Allow-Headers":"Authorization,Content-Type" };
function reply(data,status=200){return new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}})}
function enc(s){return encodeURIComponent(s).replace(/[!'()*]/g,c=>"%"+c.charCodeAt(0).toString(16).toUpperCase())}
function hex(buf){return [...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,"0")).join("")}
async function hmac(key,data){return crypto.subtle.sign("HMAC",key,new TextEncoder().encode(data))}
async function signingKey(secret,date,region="auto",service="s3"){let k=await crypto.subtle.importKey("raw",new TextEncoder().encode("AWS4"+secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);for(const part of [date,region,service,"aws4_request"])k=await crypto.subtle.importKey("raw",await hmac(k,part),{name:"HMAC",hash:"SHA-256"},false,["sign"]);return k}
async function presign(env,key,contentType){
 const now=new Date(),stamp=now.toISOString().replace(/[:-]|.d{3}/g,""),date=stamp.slice(0,8),host=env.R2_ACCOUNT_ID+".r2.cloudflarestorage.com",path="/"+enc(env.R2_BUCKET)+"/"+key.split("/").map(enc).join("/");
 const scope=date+"/auto/s3/aws4_request",params={"X-Amz-Algorithm":"AWS4-HMAC-SHA256","X-Amz-Credential":env.R2_ACCESS_KEY_ID+"/"+scope,"X-Amz-Date":stamp,"X-Amz-Expires":"900","X-Amz-SignedHeaders":"host"};
 if(contentType)params["Content-Type"]=contentType;
 const query=Object.keys(params).sort().map(k=>enc(k)+"="+enc(params[k])).join("&");
 const canonical="PUT\n"+path+"\n"+query+"\nhost:"+host+"\n\nhost\nUNSIGNED-PAYLOAD";
 const hash=hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(canonical)));
 const toSign="AWS4-HMAC-SHA256\n"+stamp+"\n"+scope+"\n"+hash;
 const sig=hex(await crypto.subtle.sign("HMAC",await signingKey(env.R2_SECRET_ACCESS_KEY,date),new TextEncoder().encode(toSign)));
 return "https://"+host+path+"?"+query+"&X-Amz-Signature="+sig;
}
async function authorize(req,env){const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");if(!token)return null;const r=await fetch(env.SUPABASE_URL+"/auth/v1/user",{headers:{"apikey":env.SUPABASE_ANON_KEY,"Authorization":"Bearer "+token}});if(!r.ok)return null;return await r.json()}
export default {async fetch(req,env){
 if(req.method==="OPTIONS")return new Response(null,{headers:cors});
 const url=new URL(req.url);if(url.pathname==="/api/health")return reply({ok:true,service:"GameShelf API"});
 if(url.pathname!=="/uploads/init"||req.method!=="POST")return reply({error:"Not found"},404);
 try{
  const user=await authorize(req,env);if(!user?.id)return reply({error:"Unauthorized"},401);
  const body=await req.json(),name=String(body.name||""),size=Number(body.size),type=String(body.type||"application/octet-stream"),ext=(name.split(".").pop()||"").toLowerCase();
  if(!Number.isSafeInteger(size)||size<1||size>MAX_SIZE)return reply({error:"File size must be between 1 byte and 500 MB"},413);
  if(!ALLOWED.has(ext))return reply({error:"Unsupported file extension"},415);
  if(!env.R2_ACCOUNT_ID||!env.R2_ACCESS_KEY_ID||!env.R2_SECRET_ACCESS_KEY||!env.R2_BUCKET)return reply({error:"R2 is not configured"},503);
  const key="games/"+user.id+"/"+crypto.randomUUID()+"."+ext;
  const uploadUrl=await presign(env,key,type);
  let coverUploadUrl=null,coverUrl=null,coverKey=null;
  if(body.coverName){const ce=(String(body.coverName).split(".").pop()||"").toLowerCase();if(!["png","jpg","jpeg","webp"].includes(ce))return reply({error:"Cover must be PNG, JPG or WebP"},415);coverKey="covers/"+user.id+"/"+crypto.randomUUID()+"."+ce;coverUploadUrl=await presign(env,coverKey,"image/"+(ce==="jpg"?"jpeg":ce));if(env.PUBLIC_R2_BASE_URL)coverUrl=env.PUBLIC_R2_BASE_URL.replace(/\/$/,"")+"/"+coverKey}
  return reply({uploadUrl,objectKey:key,headers:{"Content-Type":type},coverUploadUrl,coverUrl});
 }catch(e){return reply({error:"Upload initialization failed"},500)}
}};
