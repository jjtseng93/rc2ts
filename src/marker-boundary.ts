// Parse an unwind boundary as separate declarations. The error, its
// re-exported marker and the checked downcast must agree across items.
import {bind,print,read,type Captures} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

const shapes={
  unit:"#[derive(Copy,Clone,Debug)] #[must_use] pub struct @typeName;",
  panic:"use std::panic;",
  marker:"pub use @origin::@marker;",
  local:"impl !Send for @typeName{}",
  raise:`impl @typeName{
      pub fn @raise(self)->!{
          std::panic::resume_unwind(Box::new(@marker))
      }
  }`,
  display:`impl std::fmt::Display for @typeName{
      fn fmt(&self,@out:&mut std::fmt::Formatter<'_>)->std::fmt::Result{
          write!(@out,@@text)
      }
  }`,
  error:"impl std::error::Error for @typeName{}",
};
const catcher=`pub fn @attempt<@F:FnOnce()->@R,@R>(@func:@F)->Result<@R,@typeName>{
    panic::catch_unwind(panic::AssertUnwindSafe(@func)).map_err(|@value|{
        if @value.is::<@marker>(){
            @typeName
        }else{
            panic::resume_unwind(@value);
        }
    })
}`;
type Role=keyof typeof shapes;
type Item={role:Role|"catch";notes:Row;fn?:Captures};

function grammar(tokens:Row){
  const {header,imports,items,footer}=sections(tokens);
  const seen=new Set<Role>(),rows:Item[]=[];
  let a:Captures={};
  if(imports.length){
    read(imports,shapes.panic);
    seen.add("panic");
    rows.push({role:"panic",notes:[]});
  }
  next:for(const {body,docs,comments} of items){
    const notes=[...docs,...comments];
    if(body[0]==="pub"&&body[1]==="fn"){
      const fn=read(body,catcher);
      a=read([fn.typeName[0],fn.marker[0]],"@typeName @marker",a);
      rows.push({role:"catch",notes,fn});
      continue;
    }
    for(const role of Object.keys(shapes) as Role[]){
      if(seen.has(role))continue;
      const match=bind(body,shapes[role],a);
      if(!match)continue;
      a=match;
      seen.add(role);
      rows.push({role,notes});
      continue next;
    }
    throw SyntaxError("unrecognized or inconsistent panic item");
  }
  const required:Role[]=["unit","panic","marker","local","raise"];
  need(required.every(k=>seen.has(k))&&
    rows.some(x=>x.fn)&&(!seen.has("error")||seen.has("display")),"incomplete panic boundary");
  return {header,rows,footer,a};
}

function markerApi(marker:string,source:Row){
  // Match the re-exported unit marker by identity, never by object shape.
  const unit="export const "+marker+"={}";
  checkSimilarity(marker,source.join(" "),unit);
  return unit+"\n";
}

export function markerBoundary(tokens:Row,ctx:RecordIndex){
  const {header,rows,footer,a}=grammar(tokens),s=ctx.scope;
  const marker=a.marker[0],name=a.typeName[0],b=s.find([marker]);
  const local=s.find([name]),origin=s.find([a.origin[0],marker]);
  need(local?.owner===s&&local.kind==="struct"&&b?.owner.local&&b.kind==="struct"&&b.name===marker&&
    origin?.owner===b.owner&&origin.name===marker,"unit panic marker");
  const item=b.owner.source().items.get(marker);
  need(item&&!item.attrs.length&&item.vis==="pub","public panic marker");
  read(item.row,"pub struct @marker;",a);
  need(a.raise[0]!=="constructor","invalid class method");
  const reserved=[name,marker,"std","panic","Error","Display","Object","Box","Send","Result","FnOnce"];
  distinct([...reserved,...rows.flatMap(r=>r.fn?.attempt??[])]);
  for(const {fn} of rows)if(fn)distinct([...reserved,fn.attempt[0],fn.F[0],fn.R[0],fn.func[0],fn.value[0]]);
  need(["FnOnce","write","Send","Result","Box"].every(n=>s.prelude(n))&&!s.macro(["write"]),"unwind prelude");
  for(const [key,path] of [
    ["panic","std::panic"],["std::panic::resume_unwind","std::panic::resume_unwind"],
    ["panic::catch_unwind","std::panic::catch_unwind"],["panic::resume_unwind","std::panic::resume_unwind"],
    ["std::fmt::Display","core::fmt::Display"],["std::fmt::Formatter","core::fmt::Formatter"],
    ["std::fmt::Result","core::fmt::Result"],["std::error::Error","core::error::Error"],
  ])need(s.find(key.split("::"))?.external===path,"panic boundary import "+key);
  need(/^(?:std|core)::panic::(?:unwind_safe::)?AssertUnwindSafe$/.test(s.find(["panic","AssertUnwindSafe"])?.external??""),
    "unwind safety wrapper");
  let text:string|undefined;
  if(a.out){
    distinct([a.out[0],"std","self"]);
    text=stringToken(a.text[0]);
    need(text!==undefined&&a.text.length===1&&!/[{}]/.test(text),"literal error display");
  }
  const spec=ctx.provide(b.owner,marker+".api",markerApi(marker,item.row));
  const lines=[...header],docs=rows.find(r=>r.role==="unit")!.notes;
  for(const {role,notes,fn} of rows){
    if(role==="unit")continue;
    if(role==="raise")lines.push(...docs);
    lines.push(...notes);
    const emit=(text:string)=>lines.push(print(fn??a,text));
    switch(role){
      case "panic":lines.push('import {std,Box,panic} from "@rc2ts/panic";');break;
      case "marker":
        lines.push(print(a,"import {@marker} from ")+JSON.stringify(spec)+";");
        emit("export {@marker}\n");break;
      case "local":break; // The unit value holds its own method, so it cannot implement Send.
      case "raise":emit(`export class @typeName{
    @raise=():never=>{
        std.panic.resume_unwind(Box.new(@marker))
    }
}
`);break;
      case "display":{
        // User strings can contain @names. Only substitute in the template.
        lines.push(print(a,`export const Display:std.fmt.Display<@typeName>={
    fmt(self,@out:std.fmt.Formatter):std.fmt.Result{
        return std.write(@out,`)+JSON.stringify(text)+`)
    }
}
`);
        break;
      }
      case "error":emit("export const Error=std.error.Error<@typeName>()\n");break;
      case "catch":emit(`export function @attempt<@R>(@func:std.FnOnce<@R>):std.Result<@R,@typeName>{
    return panic.catch_unwind(panic.AssertUnwindSafe(@func)).map_err(@value=>{
        if(@value.is(@marker)){
            return new @typeName
        }else{
            panic.resume_unwind(@value);
        }
    })
}`);break;
    }
  }
  return [...lines,...footer,""].join("\n");
}
