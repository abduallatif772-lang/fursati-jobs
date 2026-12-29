require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;
const db = new Database("fursati.sqlite");
db.pragma("journal_mode = WAL");

db.exec(`
CREATE TABLE IF NOT EXISTS jobs (
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, company TEXT NOT NULL,
 location TEXT NOT NULL, category TEXT NOT NULL, type TEXT NOT NULL,
 salary TEXT DEFAULT '', description TEXT NOT NULL, requirements TEXT DEFAULT '',
 email TEXT DEFAULT '', featured INTEGER DEFAULT 0, status TEXT DEFAULT 'pending',
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS applications (
 id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER NOT NULL, full_name TEXT NOT NULL,
 email TEXT NOT NULL, phone TEXT NOT NULL, cover_letter TEXT DEFAULT '',
 cv_path TEXT NOT NULL, status TEXT DEFAULT 'new', created_at TEXT DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(job_id) REFERENCES jobs(id)
);
`);

if (db.prepare("SELECT COUNT(*) n FROM jobs").get().n === 0) {
 const seed = db.prepare(`INSERT INTO jobs(title,company,location,category,type,salary,description,requirements,email,featured,status)
 VALUES(?,?,?,?,?,?,?,?,?,?, 'published')`);
 [
 ["محاسب مالي","شركة الريادة للتجارة","صنعاء","محاسبة ومالية","دوام كامل","يحدد بعد المقابلة","إعداد القيود اليومية ومراجعة الحسابات ومتابعة العملاء والموردين وإعداد التقارير المالية.","بكالوريوس محاسبة، خبرة 3 سنوات، إجادة Excel.","jobs@example.com",1],
 ["مصمم جرافيك","استوديو ألوان","صنعاء","تصميم وإبداع","دوام كامل","حسب الخبرة","تصميم الهويات البصرية والمواد الإعلانية وإعداد الملفات للطباعة والنشر الرقمي.","إتقان Illustrator وPhotoshop، ملف أعمال.","jobs@example.com",1],
 ["مسؤول موارد بشرية","مجموعة البناء الحديث","تعز","إدارة وموارد بشرية","دوام كامل","يحدد بعد المقابلة","متابعة شؤون الموظفين والحضور والإجازات وملفات الموارد البشرية.","خبرة عملية في الموارد البشرية ومهارات تواصل.","jobs@example.com",0],
 ["مندوب مبيعات","شركة الإمداد","إب","مبيعات وتسويق","دوام ميداني","راتب وعمولة","تنفيذ خطة المبيعات وزيارة العملاء ومتابعة التحصيل ورفع التقارير.","خبرة في المبيعات والقدرة على التنقل.","jobs@example.com",0],
 ["مطور واجهات أمامية","حلول رقمية","عن بُعد","تقنية المعلومات","عن بُعد","قابل للتفاوض","تطوير واجهات ويب سريعة ومتجاوبة والعمل مع فريق المنتج.","HTML وCSS وJavaScript وGit.","jobs@example.com",0]
 ].forEach(x=>seed.run(...x));
}

const uploadDir = path.join(__dirname, "uploads");
fs.mkdirSync(uploadDir, {recursive:true});
const storage = multer.diskStorage({
 destination: (_,__,cb)=>cb(null,uploadDir),
 filename: (_,file,cb)=>cb(null, crypto.randomUUID()+path.extname(file.originalname).toLowerCase())
});
const upload = multer({
 storage, limits:{fileSize:5*1024*1024},
 fileFilter:(_,file,cb)=>cb(null, [".pdf",".doc",".docx"].includes(path.extname(file.originalname).toLowerCase()))
});
app.use(helmet({contentSecurityPolicy:false}));
app.use(express.json({limit:"200kb"}));
app.use(express.static(path.join(__dirname,"public")));
app.use("/api", rateLimit({windowMs:15*60*1000, max:120}));

const adminSessions = new Set();
function requireAdmin(req,res,next){
 const token=(req.headers.authorization||"").replace("Bearer ","");
 if(!token || !adminSessions.has(token)) return res.status(401).json({error:"يلزم تسجيل دخول المدير"});
 next();
}
function clean(v,max=5000){return String(v||"").trim().slice(0,max);}

app.get("/api/jobs",(req,res)=>{
 const q=clean(req.query.q,100), category=clean(req.query.category,100), location=clean(req.query.location,100), type=clean(req.query.type,100);
 let sql="SELECT id,title,company,location,category,type,salary,description,requirements,featured,created_at FROM jobs WHERE status='published'";
 const args=[];
 if(q){sql+=" AND (title LIKE ? OR company LIKE ? OR description LIKE ?)";args.push(`%${q}%`,`%${q}%`,`%${q}%`);}
 if(category){sql+=" AND category=?";args.push(category);}
 if(location){sql+=" AND location=?";args.push(location);}
 if(type){sql+=" AND type=?";args.push(type);}
 sql+=" ORDER BY featured DESC, datetime(created_at) DESC";
 res.json(db.prepare(sql).all(...args));
});
app.get("/api/jobs/:id",(req,res)=>{
 const job=db.prepare("SELECT * FROM jobs WHERE id=? AND status='published'").get(Number(req.params.id));
 if(!job)return res.status(404).json({error:"الوظيفة غير موجودة"});
 res.json(job);
});
app.post("/api/jobs/:id/apply",upload.single("cv"),async(req,res)=>{
 try{
  const job=db.prepare("SELECT * FROM jobs WHERE id=? AND status='published'").get(Number(req.params.id));
  if(!job)return res.status(404).json({error:"الوظيفة غير متاحة"});
  const name=clean(req.body.full_name,120), email=clean(req.body.email,180), phone=clean(req.body.phone,40);
  if(!name||!email||!phone||!req.file)return res.status(400).json({error:"يرجى استكمال البيانات وإرفاق السيرة الذاتية"});
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return res.status(400).json({error:"البريد الإلكتروني غير صحيح"});
  const info=db.prepare("INSERT INTO applications(job_id,full_name,email,phone,cover_letter,cv_path) VALUES(?,?,?,?,?,?)")
   .run(job.id,name,email,phone,clean(req.body.cover_letter,3000),req.file.filename);
  const message=`طلب توظيف جديد\\nالوظيفة: ${job.title}\\nالشركة: ${job.company}\\nالمتقدم: ${name}\\nالهاتف: ${phone}\\nالبريد: ${email}\\nرقم الطلب: ${info.lastInsertRowid}`;
  if(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID){
   try{await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:process.env.TELEGRAM_CHAT_ID,text:message})});}catch(e){console.error("Telegram notification failed",e.message);}
  }
  res.status(201).json({message:"تم استلام طلبك بنجاح. احتفظ برقم الطلب: "+info.lastInsertRowid});
 }catch(e){console.error(e);res.status(500).json({error:"تعذر إرسال الطلب"});}
});
app.post("/api/admin/login",(req,res)=>{
 const user=clean(req.body.username,100), pass=clean(req.body.password,200);
 if(user!==process.env.ADMIN_USER || pass!==process.env.ADMIN_PASSWORD)return res.status(401).json({error:"بيانات الدخول غير صحيحة"});
 const token=crypto.randomBytes(32).toString("hex");adminSessions.add(token);
 res.json({token});
});
app.get("/api/admin/summary",requireAdmin,(req,res)=>{
 res.json({
  jobs:db.prepare("SELECT COUNT(*) n FROM jobs").get().n,
  pending:db.prepare("SELECT COUNT(*) n FROM jobs WHERE status='pending'").get().n,
  applications:db.prepare("SELECT COUNT(*) n FROM applications").get().n,
  newApplications:db.prepare("SELECT COUNT(*) n FROM applications WHERE status='new'").get().n,
  latest:db.prepare(`SELECT a.id,a.full_name,a.email,a.phone,a.status,a.created_at,j.title job_title
    FROM applications a JOIN jobs j ON j.id=a.job_id ORDER BY a.id DESC LIMIT 30`).all(),
  jobList:db.prepare("SELECT id,title,company,status,created_at FROM jobs ORDER BY id DESC LIMIT 50").all()
 });
});
app.post("/api/admin/jobs",requireAdmin,(req,res)=>{
 const b=req.body;
 const title=clean(b.title,150), company=clean(b.company,150), location=clean(b.location,100), category=clean(b.category,100), type=clean(b.type,100), description=clean(b.description,5000);
 if(!title||!company||!location||!category||!type||!description)return res.status(400).json({error:"يرجى تعبئة الحقول المطلوبة"});
 const info=db.prepare(`INSERT INTO jobs(title,company,location,category,type,salary,description,requirements,email,featured,status)
 VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(title,company,location,category,type,clean(b.salary,100),description,clean(b.requirements,3000),clean(b.email,180),b.featured?1:0,b.publish?"published":"pending");
 res.status(201).json({id:info.lastInsertRowid});
});
app.patch("/api/admin/jobs/:id",requireAdmin,(req,res)=>{
 const status=clean(req.body.status,20);
 if(!["published","pending","closed"].includes(status))return res.status(400).json({error:"حالة غير صحيحة"});
 db.prepare("UPDATE jobs SET status=? WHERE id=?").run(status,Number(req.params.id));res.json({ok:true});
});
app.patch("/api/admin/applications/:id",requireAdmin,(req,res)=>{
 const status=clean(req.body.status,20);
 if(!["new","reviewing","accepted","rejected"].includes(status))return res.status(400).json({error:"حالة غير صحيحة"});
 db.prepare("UPDATE applications SET status=? WHERE id=?").run(status,Number(req.params.id));res.json({ok:true});
});
app.get("/api/admin/cv/:id",requireAdmin,(req,res)=>{
 const a=db.prepare("SELECT cv_path FROM applications WHERE id=?").get(Number(req.params.id));
 if(!a)return res.sendStatus(404);
 res.download(path.join(uploadDir,a.cv_path));
});
app.get("*",(_,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log(`Fursati running on http://localhost:${PORT}`));
