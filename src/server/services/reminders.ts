import { eq } from 'drizzle-orm'
import { reminderCandidates, reminderKey } from '../../core/lib/reminders'
import { db, type Env } from '../db/client'
import { tripBookings, tripParticipants, trips } from '../db/schema'
import { sendPushToUsers } from './push'

function kstDate(instant:Date){return new Date(instant.getTime()+9*60*60*1000).toISOString().slice(0,10)}
export async function runReminders(env:Env,instant=new Date()){
 const d=db(env),today=kstDate(instant),tripRows=await d.select({id:trips.id,startDate:trips.startDate,status:trips.status,kind:trips.kind}).from(trips),bookingRows=await d.select({id:tripBookings.id,tripId:tripBookings.tripId,category:tripBookings.category,startAt:tripBookings.startAt}).from(tripBookings)
 const activeTrips=tripRows.filter(trip=>trip.status!=='CANCELLED')
 const bookings=bookingRows.map(b=>{const parsed=b.startAt?Date.parse(b.startAt):NaN;return {...b,startAt:Number.isFinite(parsed)?new Date(parsed+9*3600000).toISOString():null}})
 const candidates=reminderCandidates(today,activeTrips,bookings),sent:string[]=[]
 for(const candidate of candidates){
  const key=reminderKey(candidate),participants=await d.select({userId:tripParticipants.userId}).from(tripParticipants).where(eq(tripParticipants.tripId,candidate.tripId)),recipientIds=participants.map(p=>p.userId)
  if(!recipientIds.length)continue
  const isGathering=(activeTrips.find(t=>t.id===candidate.tripId)?.kind)==='GATHERING',title=candidate.kind==='TRIP_D_MINUS_1'?(isGathering?'모임 하루 전입니다':'출발 하루 전입니다'):'예약 당일입니다',body=candidate.kind==='TRIP_D_MINUS_1'?(isGathering?'내일 모임이 있습니다. 일정과 준비물을 확인해 주세요.':'내일 출발합니다. 일정과 준비물을 확인해 주세요.'):'오늘 주요 예약 일정이 있습니다.',createdAt=instant.toISOString(),linkUrl=`/trips/${encodeURIComponent(candidate.tripId)}`
  const statements=[env.DB.prepare('INSERT OR IGNORE INTO trip_reminder_sends(reminder_key,trip_id,sent_at) VALUES(?,?,?)').bind(key,candidate.tripId,createdAt),...recipientIds.map(userId=>env.DB.prepare("INSERT INTO notifications(id,user_id,type,title,body,link_url,is_read,created_at) SELECT ?,?,'REMINDER',?,?,?,0,? WHERE changes()=1").bind(crypto.randomUUID(),userId,title,body,linkUrl,createdAt))]
  const result=await env.DB.batch(statements as D1PreparedStatement[])
  if((result[0] as D1Result).meta?.changes){sent.push(key);await sendPushToUsers(env,recipientIds,{type:'REMINDER',title,body,linkUrl}).catch(error=>console.error('Reminder push failed',error))}
 }
 return sent
}
