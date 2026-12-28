import {parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {bindingParts,forParts,statements} from "./visitor-syntax";

export function text(row:Row){
  const s=row.length===1?stringToken(row[0]):undefined;
  need(s!==undefined,"expected string literal");
  return s;
}
export function emit(template:string,args:Row){
  const pieces:Row=[],literal=template.split(/\{\}|\{:\?\}/);
  need(literal.length===args.length+1&&literal.every(k=>!/[{}]/.test(k)),"unsupported writer format");
  for(let i=0;i<literal.length;i++){
    if(literal[i]||!args.length)pieces.push(JSON.stringify(literal[i]));
    if(i<args.length)pieces.push(args[i]);
  }
  return pieces.join(" + ");
}

type Variables=Map<string,string>;
function define(env:Variables,name:string,type:string){
  need(!env.has(name)&&!["r","write","written","Ok"].includes(name),"shadowed label binding");
  env.set(typeName(name),type);
  return name;
}
function arg(row:Row,n:Capture,env:Variables,debug:boolean){
  const a={...n};
  if(debug){
    need(shape(row,"Place::from(@id)",a)&&env.get(a.id)==="Local","expected unprojected local");
    return '"_" + '+a.id;
  }
  if(shape(row,"@dot::@html(&@cx.def_path_str(@id))",a)&&env.get(a.id)==="DefId")
    return n.dot+"."+n.html+"("+n.cx+".def_path_str("+a.id+"))";
  delete a.id;
  if(shape(row,"@id.name",a)&&env.get(a.id)==="Var")return a.id+".name";
  delete a.id;
  if(shape(row,"@escape(&@body.local_decls[@id].ty)",a)&&env.get(a.id)==="Local")
    return n.escape+"("+n.body+".local_decls.at("+a.id+").ty)";
  if(shape(row,"@escape(&@body.return_ty())",a))return n.escape+"("+n.body+".return_ty())";
  if(shape(row,"@escape(&@id.ty)",a)&&env.get(a.id)==="Decl")return n.escape+"("+a.id+".ty)";
  if(shape(row,"@escape(&@id.value)",a)&&env.get(a.id)==="Var")return n.escape+"("+a.id+".value)";
  throw SyntaxError("unsupported label argument "+row.join(" "));
}

export function labelBody(n:Capture,notes:(end:number)=>Row,offset:number,body:Row){
  function block(row:Row,start:number,env:Variables,outer=false){
    const out:Row=[];
    let complete=false;
    for(const stmt of statements(row)){
      const {kind,head,tail,at}=stmt,a={...n};
      out.push(...notes(start+at+1));
      if(kind==="let"){
        const {pattern,value,mut}=bindingParts(head);
        need(!mut&&pattern.length===1,"invalid declaration");
        if(shape(value,"@body.source.def_id()",a)){
          out.push("let "+define(env,pattern[0],"DefId")+" = "+n.body+".source.def_id();");
        }else{
          need(shape(value,"&@body.local_decls[@id]",a)&&env.get(a.id)==="Local","expected local declaration");
          out.push("let "+define(env,pattern[0],"Decl")+" = "+n.body+".local_decls.at("+a.id+");");
        }
      }else if(stmt.block){
        const child=new Map(env);
        need(!stmt.otherwise,"unsupported branch");
        if(kind==="for"){
          const {pattern,value}=forParts(head);
          if(shape(value,"@body.args_iter().enumerate()",a)){
            need(shape(pattern,"(@i,@local)",a),"missing local index");
            define(child,a.i,"usize");
            define(child,a.local,"Local");
            out.push("let "+a.i+" = 0;","for (let "+a.local+" of "+n.body+".args_iter()) {");
          }else{
            const vars=shape(value,"&@body.var_debug_info",a);
            need(pattern.length===1&&(vars||shape(value,"@body.vars_and_temps_iter()",a)),"unsupported iterator");
            const key=define(child,pattern[0],vars?"Var":"Local");
            out.push("for (let "+key+" of "+n.body+(vars?".var_debug_info":".vars_and_temps_iter()")+") {");
          }
        }else{
          need(kind==="if","expected branch");
          if(shape(head,"@id>0",a)&&env.get(a.id)==="usize")out.push("if ("+a.id+" > 0) {");
          else{
            need(shape(head,"@id.mutability.is_mut()",a)&&env.get(a.id)==="Decl","invalid mutability condition");
            out.push("if ("+a.id+".mutability.is_mut()) {");
          }
        }
        out.push(indent(block(stmt.block,start+at+head.length+2,child)));
        if(a.i)out.push("    "+a.i+"++;");
        out.push("}");
      }else if(tail&&outer&&head.join("")==="Ok(())"){
        complete=true;
        out.push("return Ok();");
      }else{
        need(!tail&&head.slice(0,3).join("")==="write!("&&head.slice(-2).join("")===")?","expected write!?");
        const [sink,pattern,...args]=parts(head.slice(3,-2),true);
        need(sink.join("")===n.sink&&pattern,"expected writer and format");
        const template=text(pattern),fields=[...template.matchAll(/\{(:\?)?\}/g)];
        const values=args.map((x,i)=>arg(x,n,env,!!fields[i]?.[1]));
        out.push("r = write("+n.sink+", "+emit(template,values)+");","if (!r.ok) return r;");
      }
    }
    need(!outer||complete,"missing formatter result");
    return out.join("\n");
  }
  return "let r;\n"+block(body,offset,new Map(Object.values(n).map(k=>[k,"reserved"])),true);
}
