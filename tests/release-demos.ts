// Prepare data on the host. The isolated shell running LLVM programs does
// not need Bun, a JS test runner or a checkout to consume the cases.
import {mkdirSync,readdirSync} from "node:fs";
import {join} from "node:path";
import {parseDemo} from "../src/demos";

const dir=join(Bun.argv[2],"cases");
mkdirSync(dir);
const names:string[]=[],runs:string[]=[];
function quote(value:string){return "'"+value.replaceAll("'","'\\''")+"'";}
for(const entry of readdirSync("examples",{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
  if(!entry.isFile()||!entry.name.endsWith(".rs"))continue;
  const name=entry.name.slice(0,-3);
  if(!/^[\p{ID_Start}_][\p{ID_Continue}-]*$/u.test(name))throw Error("invalid Rust demo name "+name);
  names.push(name);
  const spec=parseDemo(await Bun.file(join("examples",entry.name)).text());
  for(const [i,sample] of (spec?.cases??[undefined]).entries()){
    const id=name+"."+i;
    if(sample?.input!==undefined)await Bun.write(join(dir,id+".input"),sample.input);
    if(sample?.stdout!==undefined)await Bun.write(join(dir,id+".expected"),sample.stdout);
    const args=(sample?.args??[]).map(s=>s==="$file"?"/cases/"+id+".input":s);
    runs.push("run_case "+[name,id,...args].map(quote).join(" "));
  }
}
if(!names.length)throw Error("no demos");
await Bun.write(join(dir,"run.sh"),runs.join("\n")+"\n");
console.log(names.join(" "));
