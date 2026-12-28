import {ensure} from "./body-inputs";
import {VectorImports} from "./host-vector-syntax";
import {parts,type Row} from "./item-syntax";
import {importRules} from "./macro-imports";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {layoutItems,Layouts} from "./slot-layout";

function display(token:string,label:string,values:Row){
  const s=stringToken(token);ensure(s!==undefined&&s.isWellFormed(),"invalid assertion literal");
  const parts=s.split(/(\{\w*\})/);
  let used=false;
  const out=parts.map((x,i)=>{
    if(!(i%2)){
      ensure(!/[{}]/.test(x),"unsupported format syntax");
      return x.replace(/\\|`|\$\{/g,"\\$&").replaceAll("\r","\\r");
    }
    const name=x.slice(1,-1);
    if(name){ensure(values.includes(name),"unknown format value");return "${"+name+"}";}
    ensure(!used,"extra format field");used=true;
    return "${$"+label+"}";
  });
  ensure(used,"missing label field");
  return "`"+out.join("")+"`";
}

class Cases extends Layouts{
  readonly rules=new Map<string,number>();
  define(row:Row){
    const rules=importRules(row.slice(4,-1),true);
    ensure(row[1]==="!"&&row[3]==="{"&&row.at(-1)==="}"&&rules.length===1,"unsupported check rule");
    const {pattern,expansion}=rules[0],name=this.bind(row[2]);
    const formals=parts(pattern).map((p,i)=>{
      const k=shape(p,i?"$@id:ident":"$@id:literal");
      ensure(k,"expected macro parameter");return k.id;
    });
    const [label,make,...ops]=formals;
    ensure(ops.length&&new Set(formals).size===formals.length,"invalid check arguments");
    const outer=new MethodSyntax(expansion),body=new MethodSyntax(outer.group("{"));
    outer.done();
    const lines:Row=[],used=new Set<string>();
    while(body.peek()){
      body.need("for");
      const bindings=shape(body.group("("),"@lhs,@rhs,@expected");body.need("in");
      const table=body.take(),expr=body.group("{");
      ensure(bindings&&this.tables.has(table),"unresolved case table");
      const {lhs,rhs,expected}=bindings,message=expr.at(-6)!;
      ensure(stringToken(message)!==undefined,"invalid label");
      const p=shape(expr,`let @place=@bb($@make(@lhs));assert_eq!($@op(&@place,@bb(@rhs)),@expected,${message},$@label);`,
        {...bindings,label,make});
      ensure(p&&ops.includes(p.op)&&this.env.imported(p.bb)==="hint::black_box","invalid test function");
      const names=[lhs,rhs,expected,p.place];
      ensure(names.every(k=>typeName(k)===k)&&new Set([...names,p.bb,"call","assert_eq",table]).size===8,"shadowed macro variable");
      used.add(p.op);
      const msg=display(message,label,names.slice(0,3));
      lines.push(`for (let [${lhs}, ${rhs}, ${expected}] of ${table}) {
    let ${p.place} = ${p.bb}($${make}(${lhs}));
    assert_eq(call($${p.op}, ${p.place}, ${p.bb}(${rhs})), ${expected}, ${msg});
}`);
    }
    ensure(used.size===ops.length,"unreferenced operation");
    this.rules.set(name,formals.length);
    const params=formals.map((id,i)=>"$"+id+": "+(i===0?"string":i===1?"Make":"Op"));
    return "function "+name+"("+params.join(", ")+") {\n"+indent(lines.join("\n"))+"\n}";
  }
  entry(row:Row){
    const c=new MethodSyntax(row),lines:Row=[];
    c.need("fn","main","(",")");
    const body=new MethodSyntax(c.group("{"));c.done();
    while(body.peek()){
      const name=body.take();body.need("!");
      const args=parts(body.group("("));body.need(";");
      ensure(args.length===this.rules.get(name)&&args.every(r=>r.length===1),"unknown macro call");
      const [literal,make,...ops]=args.map(r=>r[0]),label=stringToken(literal),type=this.makers.get(make);
      ensure(type&&label!==undefined&&label.isWellFormed(),"invalid test constructor");
      for(const op of ops){
        const reader=this.readers.get(op);
        ensure(reader&&reader.type===type.type&&reader.bytes===type.bytes,"reader type mismatch");
      }
      lines.push(name+"("+[JSON.stringify(label),make,...ops].join(", ")+");");
    }
    ensure(lines.length,"empty test program");
    return "function main() {\n"+indent(lines.join("\n"))+"\n}";
  }
  dispatch(){
    // Preserve each first-class wrapper but make targets explicit to Bun.
    const cases=[...this.impls.values()].map(f=>"if (f === "+f+") return "+f+"(x, y);");
    return "function call(f: Op, x: Slot, y: i128) {\n"+indent([...cases,'throw Error("unknown operation");'].join("\n"))+"\n}";
  }
}

export function slotProgram(tokens:Row,scope:RecordScope){
  const m=layoutItems(tokens),env=new VectorImports(scope,m.uses),p=new Cases(env);
  ensure(scope.primitive("i128")&&scope.primitive("u8")&&scope.prelude("assert_eq")&&!scope.macro(["assert_eq"]),"unexpected prelude");
  for(const u of m.uses){
    const path=env.external(u.path);
    ensure(path==="intrinsics"||path==="hint::black_box","unexpected import");
    env.use(path.split("::").at(-1)!,u.local);
  }
  for(const name of ["assert_eq","i128","Slot","Make","Op"])env.use(name);
  p.bind("call");p.bind("Error");
  const lines:Row=[];
  let dispatch=false;
  for(const d of m.items){
    ensure(!d.vis,"public slot item");
    const row=d.row.slice(d.start);lines.push(...d.notes);
    if(row[0]==="struct")lines.push(p.record(row,m.attrs.get(row[1])!));
    else if(row[0]==="const")lines.push(p.table(row));
    else if(row[0]==="macro_rules"){
      if(!dispatch)lines.push(p.dispatch(),"");
      dispatch=true;
      lines.push(p.define(row));
    }else if(row[0]==="fn"&&row[1]==="main"){
      p.bind("main");env.functions.set("main",row);
      lines.push(p.entry(row));
    }else if(row[0]==="fn"&&!dispatch)lines.push(p.fn(row));
    else throw SyntaxError("unsupported slot declaration");
    lines.push("");
  }
  ensure(dispatch&&p.impls.size>0&&p.layouts.size===m.attrs.size,"incomplete slot program");
  return [...m.header,env.render(),"",...lines,...m.footer,"if (import.meta.main) main();",""].join("\n");
}
