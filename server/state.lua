-- One Redis transaction boundary for the queue, resource reservations and case state.
local op, id = ARGV[1], ARGV[2]
local data = cjson.decode(ARGV[3])
local time = redis.call('TIME')
local now = tonumber(time[1])*1000 + math.floor(tonumber(time[2])/1000)
local function read(group,key)
  local value=redis.call('HGET',group,key)
  if value then return cjson.decode(value) end
end
local function save(group,record)
  redis.call('HSET',group,record.id,cjson.encode(record))
end
local function fail(message) return cjson.encode({error=message}) end
local function available(unit)
  if not unit.caseId and unit.lastSeen > now-90000 then
    redis.call('GEOADD','available',unit.lng,unit.lat,unit.id)
  end
end
local function expire()
  local stale=redis.call('ZRANGEBYSCORE','heartbeats','-inf',now-90000)
  for _,key in ipairs(stale) do
    redis.call('ZREM','available',key)
    redis.call('ZREM','heartbeats',key)
  end
end
local function distance(a,b)
  local rad=math.pi/180
  local d=math.sin((b.lat-a.lat)*rad/2)^2+math.cos(a.lat*rad)*math.cos(b.lat*rad)*math.sin((b.lng-a.lng)*rad/2)^2
  return 12742*math.asin(math.sqrt(math.min(1,d)))
end
local function hospitalFor(job)
  local best,score=nil,-1
  for _,raw in ipairs(redis.call('HVALS','hospitals')) do
    local h=cjson.decode(raw)
    if h.beds>0 then
      local match=(job.type=='cardiac' and h.cardiac) or job.type=='general'
      local value=(match and 0.50 or 0)+0.35/(1+distance(job,h)/10)+0.15*math.min(h.beds,20)/20
      if value>score or (value==score and h.id<best.id) then best,score=h,value end
    end
  end
  return best,score
end
if op=='hospital' then
  local h=read('hospitals',id)
  if h then
    if data.expectedBeds~=nil and data.expectedBeds~=h.beds then return fail('Capacity changed. Refresh and review the latest count.') end
    h.beds=data.beds; h.cardiac=data.cardiac
  else
    h=data; h.id=id
  end
  save('hospitals',h)
elseif op=='gps' then
  local u=read('units',id) or {id=id}
  u.lat=data.lat; u.lng=data.lng; u.lastSeen=now
  save('units',u)
  redis.call('ZADD','heartbeats',now,id)
  available(u)
elseif op=='create' then
  if read('cases',id) then return fail('Case already exists') end
  local seq=redis.call('INCR','sequence')
  data.id=id; data.status='queued'; data.created=now
  save('cases',data)
  redis.call('ZADD','queue',seq+(data.type=='cardiac' and 0 or 1000000000000),id)
elseif op=='dispatch' then
  expire()
  for _,key in ipairs(redis.call('ZRANGE','queue',0,-1)) do
    local job=read('cases',key)
    local nearest=redis.call('GEOSEARCH','available','FROMLONLAT',job.lng,job.lat,'BYRADIUS',50,'km','ASC','COUNT',1)
    if #nearest>0 then
      local h,score=hospitalFor(job)
      if h then
        local u=read('units',nearest[1])
        -- Lease belongs to this case until completion. Assignment and removal are atomic.
        if redis.call('SET','claim:'..u.id,job.id,'NX') then
          redis.call('ZREM','queue',job.id); redis.call('ZREM','available',u.id)
          job.status='assigned'; job.unit=u.id; job.hospital=h.id; job.routingScore=score
          h.beds=h.beds-1; u.caseId=job.id
          save('cases',job); save('units',u); save('hospitals',h)
          return cjson.encode(job)
        end
      end
    end
  end
  return 'null'
elseif op=='advance' then
  local job=read('cases',id)
  if not job or job.unit~=data.unit then return fail('No matching assignment') end
  local nextState={assigned='transporting',transporting='completed'}
  if nextState[job.status]~=data.status then return fail('Invalid case transition') end
  job.status=data.status
  if job.status=='completed' then
    local u=read('units',job.unit)
    u.caseId=nil; redis.call('DEL','claim:'..u.id); available(u); save('units',u)
  end
  save('cases',job)
elseif op=='cancel' then
  local job=read('cases',id)
  if not job or job.status~='queued' then return fail('Only queued cases can be cancelled') end
  job.status='cancelled'; redis.call('ZREM','queue',id); save('cases',job)
else return fail('Unknown operation') end
return cjson.encode({ok=true})
