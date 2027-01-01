// node mark.cjs N [단계번호...] : 계획서의 작업 N 칸을 체크하고 상태 줄을 고친다
const fs=require("fs"),f="docs/superpowers/plans/2027-01-01-mobiparty-v2.md",[n,...steps]=process.argv.slice(2);
let t=fs.readFileSync(f,"utf8").split(/^(?=## )/m);
t=t.map(s=>s.startsWith(`## 작업 ${n}:`)?s.split("\n").map(l=>steps.length&&!steps.some(x=>l.startsWith(`- [ ] **${x}`))?l:l.replace("- [ ]","- [x]")).join("\n"):s).join("");
if(!steps.length)t=t.replace(/작업 \d+까지 완료/,`작업 ${n}까지 완료`);
fs.writeFileSync(f,t);
