import {expect,test} from "bun:test";
import {existsSync,lstatSync,mkdtempSync,mkdirSync,readFileSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {removalEntry} from "../src/host-tree";
import {buildProbe} from "./native-audit";

test("recursive removal refuses ambiguous directory endpoints before deleting their contents",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-tree-remove-"));
  try{
    for(const p of ["","/","///",".","..","child/.","child/../","child/./"])expect(removalEntry(p)).toBeNull();
    expect(removalEntry("a/./b///")).toBe("a/./b");
    const entry=join(dir,"main.ts");
    await Bun.write(entry,`
import {TreeFs,not_found} from ${JSON.stringify(join(import.meta.dir,"../src/host-tree.ts"))};
async function remove(path:string){
  try{await TreeFs.remove_dir_all(path);return "deleted";}
  catch(e){return not_found(e)?"missing":"refused";}
}
for(const path of ["real/.","real/sub/..","link/","link///","link/.","file","file/","broken/","missing/."])
  console.log(path,await remove(path));
console.log("link",await remove("link"));
console.log("ordinary",await remove("ordinary///"));
`);
    const {probe,causes,log}=buildProbe(dir,entry,null);
    expect(causes,log).toBe(0);
    for(const mode of ["jit","native"]){
      const cwd=join(dir,mode);
      mkdirSync(join(cwd,"real/sub"),{recursive:true});
      mkdirSync(join(cwd,"ordinary/sub"),{recursive:true});
      writeFileSync(join(cwd,"real/keep"),"target");
      writeFileSync(join(cwd,"file"),"file");
      symlinkSync("real",join(cwd,"link"));
      symlinkSync("missing",join(cwd,"broken"));
      symlinkSync("../real",join(cwd,"ordinary/link"));
      const run=Bun.spawnSync(mode==="jit"?[process.execPath,entry]:[probe],{cwd});
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe(
        "real/. refused\nreal/sub/.. refused\nlink/ refused\nlink/// refused\nlink/. refused\n"+
        "file refused\nfile/ refused\nbroken/ missing\nmissing/. missing\nlink deleted\nordinary deleted\n");
      expect(existsSync(join(cwd,"link"))).toBe(false);
      expect(existsSync(join(cwd,"ordinary"))).toBe(false);
      expect(lstatSync(join(cwd,"broken")).isSymbolicLink()).toBe(true);
      expect(readFileSync(join(cwd,"real/keep"),"utf8")).toBe("target");
      expect(readFileSync(join(cwd,"file"),"utf8")).toBe("file");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60000);
