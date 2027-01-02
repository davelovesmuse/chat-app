import multer from 'multer';import fs from 'node:fs';import os from 'node:os';
import mongoose from 'mongoose';
import rateLimit from 'express-rate-limit';

// No application file-size limit: uploads stream to a temp file, then to GridFS.
const BLOCKED = new Set('exe dll bat cmd com scr msi ps1 vbs vbe js mjs cjs jar class apk dmg iso img bin run deb rpm sh bash zsh php phtml asp aspx jsp cgi pl py rb html htm xhtml svg xml xsl swf hta lnk reg inf msc cpl gadget ins jse ws wsf wsc sct'.split(' '));
const ALLOWED = {
  png:['image/png','image'], jpg:['image/jpeg','image'], jpeg:['image/jpeg','image'], gif:['image/gif','image'], webp:['image/webp','image'],
  pdf:['application/pdf','file'], txt:['text/plain','file'], md:['text/markdown','file'], csv:['text/csv','file'],
  doc:['application/msword','file'], docx:['application/vnd.openxmlformats-officedocument.wordprocessingml.document','file'],
  xls:['application/vnd.ms-excel','file'], xlsx:['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','file'],
  ppt:['application/vnd.ms-powerpoint','file'], pptx:['application/vnd.openxmlformats-officedocument.presentationml.presentation','file'],
  zip:['application/zip','file'], mp3:['audio/mpeg','file'], wav:['audio/wav','file'], mp4:['video/mp4','file'], webm:['video/webm','file']
};
const MIME_ALIASES = { 'image/jpg':'image/jpeg','text/x-markdown':'text/markdown','application/x-zip-compressed':'application/zip','audio/x-wav':'audio/wav','audio/wave':'audio/wav' };
export function sanitizeFilename(name, ext) {
  let base = String(name || 'file').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').split(/[\\/]/).pop() || 'file';
  base = base.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9._-]+/g,'_').replace(/\.{2,}/g,'.').replace(/^[._-]+|[._-]+$/g,'').slice(0,100) || 'file';
  return `${base}.${ext}`;
}
function extOf(name){ const m=String(name||'').toLowerCase().match(/\.([a-z0-9]+)$/); return m?m[1]:''; }
function starts(buf, bytes, off=0){ return bytes.every((b,i)=>buf[off+i]===b); }
function ascii(buf, s, off=0){ return buf.subarray(off, off+s.length).toString('latin1')===s; }
export function validateFile(file){
  if(!file || !(file.buffer?.length || file.head?.length || file.size)) return {error:'No file uploaded'};
  
  const parts = String(file.originalname||'').toLowerCase().split('.').slice(1);
  if(parts.some(p=>BLOCKED.has(p))) return {error:'That file type is blocked for security'};
  const ext = extOf(file.originalname); const spec = ALLOWED[ext];
  if(!spec) return {error:'File type not allowed. Allowed: images, PDF, text, Office documents, ZIP, MP3/WAV, MP4/WebM'};
  const [mimeType, kind] = spec;
  const declared = MIME_ALIASES[file.mimetype] || file.mimetype;
  if(declared && declared !== 'application/octet-stream' && declared !== mimeType && !(ext==='md'&&declared==='text/plain') && !(ext==='csv'&&declared==='application/vnd.ms-excel')) return {error:'File type does not match its extension'};
  const b=file.buffer || file.head; if(!b?.length) return {error:'No file uploaded'}; let ok=false;
  if(ext==='png') ok=starts(b,[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  else if(ext==='jpg'||ext==='jpeg') ok=starts(b,[0xff,0xd8,0xff]);
  else if(ext==='gif') ok=ascii(b,'GIF87a')||ascii(b,'GIF89a');
  else if(ext==='webp') ok=ascii(b,'RIFF')&&ascii(b,'WEBP',8);
  else if(ext==='pdf') ok=ascii(b,'%PDF-');
  else if(['zip','docx','xlsx','pptx'].includes(ext)) ok=starts(b,[0x50,0x4b,0x03,0x04])||starts(b,[0x50,0x4b,0x05,0x06]);
  else if(['doc','xls','ppt'].includes(ext)) ok=starts(b,[0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]);
  else if(ext==='mp3') ok=ascii(b,'ID3')||(b[0]===0xff&&(b[1]&0xe0)===0xe0);
  else if(ext==='wav') ok=ascii(b,'RIFF')&&ascii(b,'WAVE',8);
  else if(ext==='mp4') ok=ascii(b,'ftyp',4);
  else if(ext==='webm') ok=starts(b,[0x1a,0x45,0xdf,0xa3]);
  else if(['txt','md','csv'].includes(ext)) { const sample=b.subarray(0,Math.min(b.length,8192)); const text=sample.toString('utf8').trimStart().toLowerCase(); ok=!sample.includes(0) && !/^(<!doctype|<html|<script|<\?xml)/.test(text) && ![...sample].some(c=>c<9||(c>13&&c<32)); }
  if(!ok) return {error:'File contents do not match its extension'};
  return {ext, mimeType, kind, filename:sanitizeFilename(file.originalname, ext)};
}
function bucket(){ if(!mongoose.connection.db) throw new Error('Database not ready'); return new mongoose.mongo.GridFSBucket(mongoose.connection.db,{bucketName:'uploads'}); }
export async function deleteGridFile(fileId){ if(!fileId) return; try{ await bucket().delete(new mongoose.Types.ObjectId(String(fileId))); }catch(e){ if(!/FileNotFound|not found/i.test(String(e?.message||e))) throw e; } }
const limiter=(max)=>rateLimit({windowMs:15*60*1000,max,standardHeaders:true,legacyHeaders:false,message:{error:'Too many requests, please try again later.'}});
const upload=multer({storage:multer.diskStorage({destination:(req,file,cb)=>cb(null,os.tmpdir()),filename:(req,file,cb)=>cb(null,`chat-upload-${Date.now()}-${Math.random().toString(36).slice(2)}`)}),limits:{files:1,fields:2,fieldSize:4096,parts:4},fileFilter:(req,file,cb)=>{ const ext=extOf(file.originalname); if(ext!=='bin'&&(!ALLOWED[ext]||BLOCKED.has(ext))) return cb(Object.assign(new Error('File type not allowed'),{status:415})); cb(null,true); }});

export function registerUploadRoutes(app,{auth,Room,Message,isMember,cleanText,validEncrypted,emitToRoom}){ const cleanupOrphans=async()=>{ try{ if(!mongoose.connection.db) return; const referenced=new Set((await Message.distinct('attachment.fileId')).map(String)); const cutoff=new Date(Date.now()-3600*1000); const files=await bucket().find({uploadDate:{$lt:cutoff}}).toArray(); let removed=0; for(const f of files){ if(!referenced.has(String(f._id))){ await bucket().delete(f._id); removed+=1; } } if(removed) console.warn(JSON.stringify({ts:new Date().toISOString(),event:'gridfs_orphans_removed',removed})); }catch(e){ console.error('gridfs cleanup',e); } }; setTimeout(cleanupOrphans,60000).unref?.(); setInterval(cleanupOrphans,6*3600*1000).unref?.();
  app.post('/api/rooms/:roomId/messages/file',auth,limiter(30),(req,res)=>{
    upload.single('file')(req,res,async(err)=>{
      if(err){ if(req.file?.path) fs.promises.unlink(req.file.path).catch(()=>{}); return res.status(err.status||400).json({error:err.message}); }
      res.on('close',()=>{ if(req.file?.path) fs.promises.unlink(req.file.path).catch(()=>{}); }); let fileId;
      try{
        const {roomId}=req.params;
        if(!mongoose.isValidObjectId(roomId)) return res.status(400).json({error:'Invalid room'});
        const room=await Room.findById(roomId);
        if(!room) return res.status(404).json({error:'Room not found'});
        if(!isMember(room,req.user.id)) return res.status(403).json({error:'Join this room first',code:'ROOM_PASSWORD_REQUIRED',roomId});
        let encrypted; try{ encrypted=JSON.parse(req.body?.encrypted||'null'); }catch{ encrypted=null; } if(req.body?.content || !validEncrypted(encrypted) || encrypted.keyId!==room.e2eeKeyId) return res.status(400).json({error:'Files must be end-to-end encrypted'});
        const caption='';
        fileId=await new Promise((resolve,reject)=>{ const s=bucket().openUploadStream('encrypted.bin',{contentType:'application/octet-stream',metadata:{room:roomId,uploader:String(req.user.id),encrypted:true}}); s.on('error',reject); s.on('finish',()=>resolve(s.id)); const rs=fs.createReadStream(req.file.path); rs.on('error',reject); rs.pipe(s); });
        const msg=await Message.create({room:roomId,sender:req.user.id,senderName:req.user.username,content:caption,encrypted:{v:1,alg:'AES-GCM',keyId:encrypted.keyId,iv:encrypted.iv,ciphertext:encrypted.ciphertext},attachment:{fileId,filename:'encrypted.bin',mimeType:'application/octet-stream',size:req.file.size,kind:'file'}});
        const populated=await msg.populate('sender','username');
        emitToRoom(roomId,populated);
        return res.status(201).json(populated);
      }catch(e){ console.error('upload',e); if(fileId){try{await bucket().delete(fileId);}catch{}} return res.status(500).json({error:'Upload failed'}); }
    });
  });
  app.get('/api/files/:fileId',auth,limiter(300),async(req,res)=>{
    try{
      const {fileId}=req.params;
      if(!mongoose.isValidObjectId(fileId)) return res.status(400).json({error:'Invalid file'});
      const oid=new mongoose.Types.ObjectId(fileId);
      const msg=await Message.findOne({'attachment.fileId':oid}).lean();
      if(!msg?.attachment) return res.status(404).json({error:'File not found'});
      const room=await Room.findById(msg.room);
      if(!room||!isMember(room,req.user.id)) return res.status(403).json({error:'Join this room first',code:'ROOM_PASSWORD_REQUIRED',roomId:String(msg.room)});
      const files=await bucket().find({_id:oid}).toArray();
      if(!files.length) return res.status(404).json({error:'File not found'});
      const a=msg.attachment; const inline=a.kind==='image'&&req.query.download!=='1';
      res.set({'Content-Type':a.mimeType,'Content-Length':String(files[0].length),'Content-Disposition':`${inline?'inline':'attachment'}; filename="${a.filename}"`, 'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'none'; sandbox"});
      const stream=bucket().openDownloadStream(oid);
      stream.on('error',()=>{ if(!res.headersSent) res.status(404).json({error:'File not found'}); else res.destroy(); });
      return stream.pipe(res);
    }catch(e){ console.error('download',e); return res.status(500).json({error:'Download failed'}); }
  });
}
