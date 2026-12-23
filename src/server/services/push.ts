import { and, eq } from 'drizzle-orm'
import { db, type Env } from '../db/client'
import { notifications, pushSubscriptions } from '../db/schema'

export type PushMessage = { userId: string; title: string; body: string; linkUrl?: string | null; type: 'COMMENT'|'CHECKLIST_ASSIGNEE'|'INVITE_JOIN'|'REMINDER' }
export interface PushSender { send(userId:string,message:PushMessage):Promise<void> }
export const mockPushDeliveries: PushMessage[] = []
export class MockPushSender implements PushSender { async send(_userId:string,message:PushMessage) { mockPushDeliveries.push(message) } }
const b64=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const unb64=(value:string)=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
const concat=(...arrays:Uint8Array[])=>{const out=new Uint8Array(arrays.reduce((n,x)=>n+x.length,0));let i=0;for(const a of arrays){out.set(a,i);i+=a.length}return out}
async function hmac(key:Uint8Array,data:Uint8Array){const k=await crypto.subtle.importKey('raw',key as BufferSource,{name:'HMAC',hash:'SHA-256'},false,['sign']);return new Uint8Array(await crypto.subtle.sign('HMAC',k,data as BufferSource))}
async function hkdf(ikm:Uint8Array,salt:Uint8Array,info:Uint8Array,length:number){const prk=await hmac(salt,ikm);return (await hmac(prk,concat(info,new Uint8Array([1])))).slice(0,length)}
const info=(label:string,context:Uint8Array)=>concat(new TextEncoder().encode(`Content-Encoding: ${label}\0`),context)
async function vapidJwt(endpoint:string,env:Env){
 const publicKey=unb64(env.VAPID_PUBLIC_KEY!),privateKey=unb64(env.VAPID_PRIVATE_KEY!),audience=new URL(endpoint).origin,now=Math.floor(Date.now()/1000)
 const jwt=`${b64(new TextEncoder().encode(JSON.stringify({typ:'JWT',alg:'ES256'})))}.${b64(new TextEncoder().encode(JSON.stringify({aud:audience,exp:now+3600,sub:env.VAPID_SUBJECT!})))}`
 const key=await crypto.subtle.importKey('jwk',{kty:'EC',crv:'P-256',x:b64(publicKey.slice(1,33)),y:b64(publicKey.slice(33,65)),d:b64(privateKey),ext:true},{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
 const sig=new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(jwt)))
 return `${jwt}.${b64(sig)}`
}
async function encrypt(message:Uint8Array,subscription:{p256dh:string;auth:string}){
 const receiver=unb64(subscription.p256dh),auth=unb64(subscription.auth),salt=crypto.getRandomValues(new Uint8Array(16))
 const receiverKey=await crypto.subtle.importKey('raw',receiver as BufferSource,{name:'ECDH',namedCurve:'P-256'},false,[]),sender=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits'])
 const senderPub=new Uint8Array(await crypto.subtle.exportKey('raw',sender.publicKey)),shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:receiverKey},sender.privateKey,256))
 const authPrk=await hmac(auth,shared),ikm=await hmac(authPrk,concat(info('WebPush: info',concat(receiver,senderPub)),new Uint8Array([1])))
 const cek=await hkdf(ikm,salt,new TextEncoder().encode('Content-Encoding: aes128gcm\0'),16),nonce=await hkdf(ikm,salt,new TextEncoder().encode('Content-Encoding: nonce\0'),12)
 const key=await crypto.subtle.importKey('raw',cek as BufferSource,{name:'AES-GCM'},false,['encrypt']),plain=concat(message,new Uint8Array([2])),cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce as BufferSource,tagLength:128},key,plain as BufferSource))
 const header=new Uint8Array(21+senderPub.length);header.set(salt);new DataView(header.buffer).setUint32(16,4096);header[20]=senderPub.length;header.set(senderPub,21)
 return concat(header,cipher)
}
export class WebPushSender implements PushSender {
 constructor(private env:Env){}
 async send(userId:string,message:PushMessage){const subs=await db(this.env).select().from(pushSubscriptions).where(eq(pushSubscriptions.userId,userId));for(const sub of subs){const payload=new TextEncoder().encode(JSON.stringify({title:message.title,body:message.body,url:message.linkUrl??null}));const body=await encrypt(payload,sub);const token=await vapidJwt(sub.endpoint,this.env);const response=await fetch(sub.endpoint,{method:'POST',headers:{Authorization:`vapid t=${token}, k=${this.env.VAPID_PUBLIC_KEY}`, 'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream','TTL':'86400'},body});if(response.status===404||response.status===410)await db(this.env).delete(pushSubscriptions).where(eq(pushSubscriptions.id,sub.id));}}
}
export function createPushSender(env:Env):PushSender{return env.PUSH_MODE==='mock'?new MockPushSender():new WebPushSender(env)}
export async function sendPushToUsers(env:Env,userIds:string[],message:Omit<PushMessage,'userId'>){await Promise.all([...new Set(userIds)].map(userId=>createPushSender(env).send(userId,{...message,userId})))}
export async function recordInApp(env:Env,userIds:string[],message:{type:string;title:string;body:string;linkUrl?:string|null}){const createdAt=new Date().toISOString();await Promise.all([...new Set(userIds)].map(userId=>db(env).insert(notifications).values({id:crypto.randomUUID(),userId,type:message.type,title:message.title,body:message.body,linkUrl:message.linkUrl??null,isRead:false,createdAt})))}
export async function recordNotification(env:Env,message:PushMessage,sendPush=true){await db(env).insert(notifications).values({id:crypto.randomUUID(),userId:message.userId,type:message.type,title:message.title,body:message.body,linkUrl:message.linkUrl??null,isRead:false,createdAt:new Date().toISOString()});if(sendPush)await createPushSender(env).send(message.userId,message)}
export async function notifyUsers(env:Env,userIds:string[],message:Omit<PushMessage,'userId'>){await Promise.all([...new Set(userIds)].map(userId=>recordNotification(env,{...message,userId},true)))}
