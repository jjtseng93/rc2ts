import type {MirBody} from "./rustc";
import type {Operand} from "../output/rustc_middle/src/mir/syntax.partial";

function operand(op:Operand<unknown>){
  if(op.tag==="Constant"){
    const {ty,value}=op.data.const_;
    return value===null?ty:"const "+JSON.stringify(value);
  }
  return (op.tag==="Move"?"move _":"copy _")+op.data.local;
}

export function emitMir(body:MirBody){
  const lines=["// WARNING: This output format is intended for human consumers only","fn main() -> () {"];
  body.local_decls.forEach((ty,id)=>lines.push("    let mut _"+id+": "+ty+";"));
  body.basic_blocks.raw.forEach(({terminator:{kind}},bb)=>{
    lines.push("", "    bb"+bb+": {");
    switch(kind.tag){
      case "Call":{
        const args=kind.args.map(arg=>operand(arg.node)).join(", ");
        const target=kind.target===null?"":"return: bb"+kind.target+", ";
        lines.push("        _"+kind.destination.local+" = "+operand(kind.func)+"("+args+") -> ["+
          target+"unwind "+kind.unwind.tag.toLowerCase()+"];");
        break;
      }
      case "Goto":lines.push("        goto -> bb"+kind.target+";");break;
      case "Unreachable":lines.push("        unreachable;");break;
      case "Return":lines.push("        return;");break;
    }
    lines.push("    }");
  });
  return lines.join("\n")+"\n}\n";
}

export function depInfo(input:string,outputs:string[]){
  const source=input==="-"?"":input.replaceAll(" ","\\ ");
  return outputs.map(path=>path+": "+source+"\n\n").join("")+(source?source+":\n":"");
}
