import {MaybeTempDir,implDrop,implAsRef} from "../output/rustc_data_structures/src/temp_dir";
import type {TempDir} from "../src/manual-drop";
function code(cmd:string[]){return Number(Reflect.get(Bun.spawnSync(cmd),"exitCode"));}
class Directory implements TempDir{
  keepCount=0;
  drops=0;
  constructor(readonly name:string){}
  path(){return this.name;}
  keep(){this.keepCount++;return this.name;}
  [Symbol.dispose](){
    this.drops++;
    if(this.keepCount===0&&code(["rmdir",this.name])!==0)throw Error("rmdir failed");
  }
}
function check(keep:boolean){
  const name="./rc2ts-📂-"+String(Bun.randomUUIDv7());
  if(code(["mkdir",name])!==0)throw Error("mkdir failed");
  const handle=new Directory(name);
  try{
    const wrapper=MaybeTempDir.new(handle,keep);
    const path=implAsRef.as_ref(wrapper);
    if(path!==name)throw Error("path changed");
    implDrop.drop(wrapper);
    const exists=code(["test","-d",name])===0;
    console.log(keep,exists,handle.keepCount,handle.drops);
  }finally{if(!handle.drops||handle.keepCount)code(["rmdir",name]);}
}
check(false);
check(true);
