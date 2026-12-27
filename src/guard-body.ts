// Synchronous guard scopes. A guard may be bound, but not moved or
// returned. A drop body may perform only infallible counter updates.
import {outside,parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {pathAt,typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {bindingParts,statements} from "./visitor-syntax";

type K="u32"|"str"|"bool"|"unit"|"never"|"payload"|"result"|"guard";
type Env=Map<string,K>;
type V={kind:K;code:string};
const v=(kind:K,code:string):V=>({kind,code});
function check(x:V,t:K){need(x.kind===t,"expected "+t);return x.code;}
function number(raw:string){
  const n=Number(raw.replaceAll("_",""));
  need(/^\d[\d_]*$/.test(raw)&&Number.isSafeInteger(n)&&n<=0xffff_ffff,"invalid u32");return String(n);
}

export class GuardBody {
  readonly functions=new Map<string,K[]>();
  readonly aliases=new Map<string,string>();
  readonly guards=new Set<string>();
  readonly statics=new Set<string>();
  readonly reserved=new Set(["black_box","panic","named","forward","AtomicU32","Ordering","Drop","Box","thread","u32","str","console"]);
  constructor(readonly scope:RecordScope){}
  local(key:string){
    const id=typeName(key);
    need(!this.reserved.has(id),"shadowed guard symbol "+id);return id;
  }
  private atomic(row:Row){
    const [name,_,action]=row;
    need(this.statics.has(name)&&row[1]==="."&&["swap","fetch_add"].includes(action)&&row[3]==="("&&groupEnd(row,3)===row.length,"invalid atomic operation");
    const [arg,order,...rest]=parts(row.slice(4,-1),true);
    need(!rest.length&&arg?.length===1&&order?.length===3&&order[0]==="Ordering"&&order[1]==="::"&&
      ["Relaxed","Release","Acquire","AcqRel","SeqCst"].includes(order[2]),"invalid atomic arguments");
    return v("u32",name+"."+action+"("+number(arg[0])+", "+order[0]+"."+order[2]+")");
  }
  private expr(row:Row,locals:Env):V{
    need(row.length,"missing expression");
    const [id]=row;
    if(row.length===1){
      const text=stringToken(id);
      if(text!==undefined)return v("str",JSON.stringify(text));
      if(/^\d/.test(id))return v("u32",number(id));
      const t=locals.get(id);
      need(t&&t!=="guard","invalid local");return v(t,id);
    }
    const read=(r:Row)=>this.expr(r,locals);
    if(id==="if"){
      const at=outside(row,"{",1),next=groupEnd(row,at);
      need(row[next]==="else"&&row[next+1]==="{"&&groupEnd(row,next+1)===row.length,"invalid if value");
      const cond=check(read(row.slice(1,at)),"bool"),yes=read(row.slice(at+1,next-1)),no=read(row.slice(next+2,-1));
      need(yes.kind==="str"||yes.kind==="u32","unsupported if value");
      return v(yes.kind,cond+" ? "+yes.code+" : "+check(no,yes.kind));
    }
    for(const op of ["==","!="]){
      const at=outside(row,op);
      if(at<row.length)return v("bool",check(read(row.slice(0,at)),"u32")+" "+op+"= "+check(read(row.slice(at+1)),"u32"));
    }
    if(row[1]==="."){
      if(this.statics.has(id))return this.atomic(row);
      need(locals.get(id)==="result"&&/^is_(err|ok)\(\)$/.test(row.slice(2).join("")),"invalid thread result method");
      return v("bool",row.join(""));
    }
    const {path,end}=pathAt(row);
    need(row[end]==="("&&groupEnd(row,end)===row.length,"expected call");
    const args=parts(row.slice(end+1,-1),true),only=args.length===1?args[0]:undefined;
    if(path.length===1){
      if(id==="black_box"&&only){
        const arg=read(only);need(arg.kind==="u32"||arg.kind==="str","cannot copy argument");
        return v(arg.kind,id+"("+arg.code+")");
      }
      const params=this.functions.get(id);
      need(params&&params.length===args.length&&!locals.has(id),"invalid guard call");
      return v("unit",(this.aliases.get(id)??id)+"("+args.map((r,j)=>check(read(r),params[j])).join(", ")+")");
    }
    need(only,"expected unary guard call");
    if(path.join("::")==="Box::new")return v("payload","Box.new("+check(read(only),"u32")+")");
    if(path.join("::")==="panic::resume_unwind")return v("never","panic.resume_unwind("+check(read(only),"payload")+")");
    need(path.join("::")==="panic::catch_unwind"&&only[0]==="||","invalid catching boundary");
    const body=read(only.slice(1));
    need(body.kind==="unit"||body.kind==="never","expected unit closure");
    return v("result","panic.catch_unwind(() => "+body.code+")");
  }
  private print(row:Row,locals:Env){
    need(this.scope.prelude("println")&&row[2]==="("&&groupEnd(row,2)===row.length,"invalid println");
    const [first,...args]=parts(row.slice(3,-1),true);
    const pattern=first?.length===1&&stringToken(first[0]);
    need(typeof pattern==="string","expected a literal format");
    let code="",at=0,n=0;
    for(const m of pattern.matchAll(/\{([^{}]*)\}|[{}]/gu)){
      need(m[1]!==undefined,"unexpected format brace");
      const arg=m[1]?this.expr([m[1]],locals):this.expr(args[n++]??[],locals);
      need((!m[1]||locals.has(m[1]))&&(arg.kind==="str"||arg.kind==="u32"),"unsupported argument");
      code+=JSON.stringify(pattern.slice(at,m.index)).slice(1,-1).replace(/[`$]/g,"\\$&")+"${"+arg.code+"}";
      at=m.index+m[0].length;
    }
    need(n===args.length,"unused argument");
    return "console.log(`"+code+JSON.stringify(pattern.slice(at)).slice(1,-1).replace(/[`$]/g,"\\$&")+"`);";
  }
  emit(body:Row,locals:Env,drop=false){
    const lines:Row=[];
    for(const {head,kind,block,otherwise,tail} of statements(body)){
      if(drop){
        need(kind==="expression"&&!tail,"guard destructor must be infallible");
        lines.push(this.atomic(head).code+";");
      }else if(kind==="if"){
        need(!otherwise,"unexpected else");
        const test=check(this.expr(head,locals),"bool");
        lines.push("if ("+test+") {\n"+indent(this.emit(block!,new Map(locals)))+"\n}");
      }else if(kind==="let"){
        const {pattern,value,mut}=bindingParts(head),key=this.local(pattern[0]);
        need(pattern.length===1&&!mut&&!locals.has(key)&&!this.guards.has(key)&&!this.functions.has(key)&&!this.statics.has(key),"invalid guard local");
        if(value.length===1&&this.guards.has(value[0])){
          lines.push("using "+key+" = new "+value[0]+"();");locals.set(key,"guard");
        }else{
          const arg=this.expr(value,locals);
          lines.push("let "+key+" = "+arg.code+";");locals.set(key,arg.kind);
        }
      }else if(kind==="expression"){
        if(head[0]==="println"&&head[1]==="!")lines.push(this.print(head,locals));
        else{
          const arg=this.expr(head,locals);
          need(!tail||arg.kind==="unit"||arg.kind==="never","unexpected return value");
          lines.push(arg.code+";");
        }
      }else throw SyntaxError("unsupported guard statement");
    }
    return lines.join("\n");
  }
}
