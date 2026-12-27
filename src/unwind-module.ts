// Match the types and closure bounds of synchronous unwind boundaries.
// A single-use generic F is structural in TS, so the function argument
// carries its () => R bound and the same R appears in thread.Result<R>.
import {implementationItems} from "./associated-impl-syntax";
import {type Row} from "./item-syntax";
import {members,method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope,Declaration} from "./record-index";
import {shape,requireShape} from "./record-repetitions";
import {need} from "./traversal-model";
import {statements} from "./visitor-syntax";

const routes=new Map([
  ["Any",/^(?:std|core)::any::Any$/],
  ["panic",/^std::panic$/],
  ["AssertUnwindSafe",/^(?:std|core)::panic::(?:unwind_safe::)?AssertUnwindSafe$/],
  ["thread",/^std::thread$/],
]);

function release(d:Declaration,scope:RecordScope){
  const open=d.row.indexOf("{",d.start),a=shape(d.row.slice(d.start,open),"impl Drop for @guard");
  need(a&&!d.vis&&scope.prelude("Drop")&&scope.prelude("eprintln"),"invalid guard implementation");
  const [first,...extra]=members(d.row,open),fn=first&&!extra.length&&!first.vis&&!first.attrs.length&&method(first);
  need(fn&&fn.name==="drop"&&fn.receiver==="mut"&&!fn.params.length&&!fn.generics.length&&!fn.predicates.length&&!fn.result.length&&fn.body,"invalid guard drop");
  const code:Row=[];
  let abort=false;
  for(const {kind,head,tail} of statements(fn.body)){
    need(!abort&&kind==="expression","invalid abort sequence");
    if(shape(head,"::std::process::abort()")){
      need(scope.find(["","std","process","abort"])?.external==="std::process::abort","shadowed abort");
      code.push("std.process.abort();");abort=true;
    }else{
      const text=head.length===5&&head[0]==="eprintln"&&head[1]==="!"&&head[2]==="("&&head[4]===")"?stringToken(head[3]):undefined;
      need(!tail&&text!==undefined&&!/[{}]/.test(text),"unsupported diagnostic");
      code.push("console.error("+JSON.stringify(text)+");");
    }
  }
  need(abort,"missing abort operation");
  return {name:typeName(a.guard),body:indent("drop() {\n"+indent(code.join("\n"))+"\n}")};
}

function render(tokens:Row,scope:RecordScope){
  const p=implementationItems(tokens,["fn","struct","impl"],false);
  need(p&&p.items.length,"invalid unwind items");
  const expected=new Set<string>(),seen=new Set<string>([...routes.keys(),"Box","Send","Drop","std","console"]);
  const imports=new Set<string>(),guards=new Map<string,string>(),drops=new Set<string>();
  for(const group of p.groups)for(const u of group){
    const rule=routes.get(u.local);
    need(!u.glob&&rule&&!expected.has(u.local)&&rule.test(scope.find(u.path)?.external??"")&&rule.test(scope.find([u.local])?.external??""),"unverified unwind path");
    expected.add(u.local);
  }
  const supplied=new Set(expected);
  const add=(name:string)=>{
    const id=typeName(name);
    need(!seen.has(id),"conflicting unwind name");seen.add(id);return id;
  };
  const lines:Row=[];
  for(const {kind,d,at} of p.items){
    need(!d.attrs.length,"unsupported unwind metadata");
    const pre=d.vis?"export ":"",row=d.row.slice(d.start);
    lines.push("",...p.notes(at+d.row.length));
    if(kind==="struct"){
      const a=shape(row,"struct @id;");
      need(a,"expected a unit guard");guards.set(add(a.id),pre);
    }else if(kind==="impl"){
      const {name,body}=release(d,scope);
      need(guards.has(name)&&!drops.has(name),"unknown or repeated guard");
      drops.add(name);imports.add("std");imports.add("Drop");
      lines.push(guards.get(name)+"class "+name+" extends Drop<"+name+"> {\n"+body+"\n}");
    }else{
      const fn=method(d);
      need(fn?.body&&fn.params.length===1&&!fn.receiver&&row[0]==="fn","unsupported unwind function");
      const name=add(fn.name),arg=typeName(fn.params[0].name);
      need(!seen.has(arg),"shadowed unwind input");
      const a={name,arg},header=row.slice(0,-fn.body.length-2);
      const resume=shape(header,"fn @name(@arg:Box<dyn Any+Send>)->!",{...a});
      expected.delete("panic");imports.add("unwind as panic");
      if(resume){
        requireShape(fn.body,"panic::resume_unwind(@arg)",a);
        need(scope.prelude("Box")&&scope.prelude("Send")&&scope.find(["panic","resume_unwind"])?.external==="std::panic::resume_unwind","invalid panic payload");
        expected.delete("Any");imports.add("Box");imports.add("Any");imports.add("Send");
        lines.push(pre+"function "+name+"("+arg+": Box<Any & Send>): never {\n    panic.resume_unwind("+arg+");\n}");
      }else{
        const f=shape(header,"fn @name<@F,@R>(@arg:@F)->thread::Result<@R> where @F:FnOnce()->@R,",{...a});
        need(f&&f.F!==f.R&&scope.prelude("FnOnce")&&scope.find(["thread","Result"])?.external==="std::thread::Result"&&
          scope.find(["panic","catch_unwind"])?.external==="std::panic::catch_unwind","invalid catching signature");
        requireShape(fn.body,"panic::catch_unwind(AssertUnwindSafe(@arg))",a);
        expected.delete("thread");expected.delete("AssertUnwindSafe");
        imports.add("thread");imports.add("AssertUnwindSafe");
        const result=typeName(f.R);
        lines.push(pre+"function "+name+"<"+result+">("+arg+": () => "+result+"): thread.Result<"+result+"> {\n"+
          "    return panic.catch_unwind(AssertUnwindSafe("+arg+"));\n}");
      }
    }
  }
  need(!expected.size&&guards.size===drops.size,"incomplete unwind module");
  const names=["Box","Any","Send","unwind as panic","AssertUnwindSafe","thread","std","Drop"].filter(n=>imports.has(n));
  for(const key of routes.keys())if(imports.has(key==="panic"?"unwind as panic":key))need(supplied.has(key),"missing unwind import "+key);
  return ['import { '+names.join(", ")+' } from "@rc2ts/compat";',...lines,...p.notes(Infinity),""].join("\n");
}

export function unwindModule(tokens:Row,scope:RecordScope){
  try{return render(tokens,scope);}
  catch(e){if(!(e instanceof SyntaxError))throw e;}
}
