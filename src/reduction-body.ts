import {outside,parts,type Row} from "./item-syntax";
import {ty,type Ty} from "./ordered-types";
import {indent,stringToken} from "./record-code";
import {shape} from "./record-repetitions";
import {ReductionExpr} from "./reduction-expr";
import {fieldType} from "./reduction-types";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

const bool=ty("bool");
export class ReductionBody extends ReductionExpr{
  // Rust's ref binding does not clone a collection. A .. pattern can
  // omit fields, but there can still be only one binding per field.
  pattern(r:Row,t:Ty){
    const rec=this.c.records.get(t.name);
    need(rec&&r[1]==="{"&&(r[0]===t.name||r[0]==="Self"&&rec===this.owner)&&groupEnd(r,1)===r.length,"invalid record pattern");
    const seen=new Set(rec.fields.keys()),names:Row=[];
    let rest=false;
    for(const p of parts(r.slice(2,-1))){
      need(!rest,"fields after rest");
      if(p.length===1&&p[0]===".."){rest=true;continue;}
      const index=Number(p[0]==="ref"),k=p[index];
      need(p.length===index+1&&seen.delete(k),"unknown pattern field");
      const local=this.bind(k,fieldType(this.c,t,k));
      names.push(k===local?k:k+": "+local);
    }
    need(rest||!seen.size,"incomplete record pattern");
    return "{ "+names.join(", ")+" }";
  }
  assertion(r:Row){
    const op=r[0],eq=op==="debug_assert_eq";
    need((eq||op==="debug_assert"||op==="assert")&&r[2]==="("&&groupEnd(r,2)===r.length,"unsupported indexed macro");
    const args=parts(r.slice(3,-1),true),[a,b]=args;
    need(args.length>0&&args.length<=2,"unsupported assertion arguments");
    if(eq){
      const v=this.expr(a);need(v.t.key&&b,"expected indexed assertion");
      return op+"("+v.code+", "+this.check(b,v.t)+");";
    }
    const test=shape(a,"@v.iter_enumerated().all(|(@n,@item)| { @item.is_some() <= self.@method(@n) })");
    const all=shape(a,"@v.iter().all(|@term| !@term.is_empty())");
    let condition:string;
    if(test||all){
      const v=this.get((test??all!).v);
      need(v.t.name==="IndexVec","expected indexed iteration");
      const [k,item]=v.t.args,outer=this.env;
      this.env=new Map(outer);
      if(test){
        need(item.name==="Option","expected optional entries");
        const n=this.bind(test.n,k),entry=this.bind(test.item,item);
        const pred=this.check(["self",".",test.method,"(",test.n,")"],bool);
        condition=v.code+".every(("+entry+", "+n+") => Number("+entry+" !== None) <= Number("+pred+"))";
      }else{
        need(item.name==="Vec","expected nested vectors");
        const entry=this.bind(all!.term,item);
        condition=v.code+".data.every("+entry+" => "+entry+".length !== 0)";
      }
      this.env=outer;
    }else condition=this.check(a,bool);
    if(!b)return op+"("+condition+");";
    const str=b.length===1?stringToken(b[0]):undefined;
    need(str!==undefined,"nonliteral assertion message");
    if(!/[{}]/.test(str))return op+"("+condition+", "+JSON.stringify(str)+");";
    const m=/^([^{}]*)\{([^{}:]+):\?\}([^{}]*)$/u.exec(str);
    need(m,"unsupported assertion format");
    const v=this.get(m[2]);
    need(v.t.key||v.t.name==="DenseBitSet","unsupported debug value");
    const prefix=m[1]?JSON.stringify(m[1])+" + ":"",suffix=m[3]?" + "+JSON.stringify(m[3]):"";
    return "if (!("+condition+")) "+op+"(false, "+prefix+(v.t.key?"String("+v.code+")":v.code+".debug()")+suffix+");";
  }
  statement(r:Row){
    if(r[0]==="let"){
      const i=outside(r,"="),mut=r[1]==="mut",p=r.slice(mut||r[1]==="&"?2:1,i);
      need(i<r.length,"uninitialized binding");
      const v=this.expr(r.slice(i+1));
      const binding=p.length===1?this.bind(p[0],v.t,mut||!!v.mut&&r[i+1]==="&"):this.pattern(p,v.t);
      return "let "+binding+" = "+v.code+";";
    }
    if(r[1]==="!")return this.assertion(r);
    const i=outside(r,"=");
    if(i===r.length)return this.check(r,ty("void"))+";";
    const lhs=this.expr(r.slice(0,i)),rhs=this.check(r.slice(i+1),lhs.t);
    need(lhs.mut&&(lhs.write||lhs.t.key&&i===1),"immutable indexed assignment");
    return (lhs.write?lhs.write(rhs):lhs.code+" = "+rhs)+";";
  }
  match(r:Row,result:Ty){
    const open=outside(r,"{",1);
    need(open<r.length&&groupEnd(r,open)===r.length,"invalid match");
    const place=this.expr(r.slice(1,open)),arms=parts(r.slice(open+1,-1),true);
    need(place.t.name==="Option"&&arms.length===2,"unhandled match");
    const a=arms.find(t=>t[0]==="None"),b=arms.find(t=>t[0]==="Some");
    need(a&&b&&a[1]==="=>"&&b[1]==="(","expected both variants");
    const i=groupEnd(b,1);
    need(b[i]==="=>","unsupported arm guard");
    const first=this.check(a.slice(2),result),pattern=this.pattern(b.slice(2,i-1),place.t.args[0]);
    return ["let $entry = "+place.code+";","if ($entry === None) return "+first+";",
      "let "+pattern+" = $entry;","return "+this.check(b.slice(i+1),result)+";"];
  }
  block(r:Row,result:Ty,offset:number,debug:boolean):string{
    const lines:Row=[],outer=this.env;
    this.env=new Map(outer);
    let done=false;
    for(let i=0;i<r.length;){
      lines.push(...this.c.notes(offset+i+1));
      const op=r[i];
      if(op==="for"||op==="if"||op==="while"){
        const open=outside(r,"{",i+1);
        need(open<r.length,"missing indexed block");
        const header=r.slice(i,open),end=groupEnd(r,open);
        const before=this.env,pre:Row=[];
        this.env=new Map(before);
        let prefix:string;
        if(op==="for"){
          const pairs=shape(header,"for &[@a,@b] in @v.array_windows::<2>().rev()");
          const each=shape(header,"for &@a in @v");
          need(pairs||each,"unsupported iterator loop");
          const v=this.get((pairs??each!).v);
          need((v.t.name==="Vec"||v.t.name==="slice")&&v.t.args[0].key,"non-scalar indexed loop");
          const a=this.bind((pairs??each!).a,v.t.args[0]);
          if(pairs){
            const b=this.bind(pairs.b,v.t.args[0]);
            prefix="for (let $i = "+v.code+".length - 2; $i >= 0; $i--)";
            pre.push("let "+a+" = "+v.code+"[$i], "+b+" = "+v.code+"[$i + 1];");
            // The borrowed windows run over a private path buffer. Replacing
            // it, resizing it or invoking a mutating receiver would invalidate
            // the reverse iterator.
            const row=r.slice(open+1,end-1);
            need(!row.includes(pairs.v)&&!row.some((s,j)=>s==="self"&&row[j+1]==="."&&row[j+3]==="("),"modified window source");
          }else prefix="for (const "+a+" of "+v.code+")";
        }else if(op==="while"&&header[1]==="let"){
          need(header.slice(2,5).join("")==="&Some(","expected a borrowed Some");
          const j=groupEnd(header,4);
          need(header[j]==="="&&header[j+1]==="&","expected a borrowed place");
          const v=this.expr(header.slice(j+2));
          need(v.t.name==="Option","expected an optional place");
          prefix="while (true)";
          pre.push("let $entry = "+v.code+";","if ($entry === None) break;",
            "let "+this.pattern(header.slice(5,j-1),v.t.args[0])+" = $entry;");
        }else prefix=op+" ("+this.check(header.slice(1),bool)+")";
        const body=this.block(r.slice(open+1,end-1),ty("void"),offset+open+1,debug);
        lines.push(prefix+" {",indent([...pre,body].join("\n")),"}");
        this.env=before;i=end;
        if(op==="if"&&r[i]==="else"){
          need(r[i+1]==="{","expected an else block");
          const j=groupEnd(r,i+1);
          lines[lines.length-1]+=" else {";
          lines.push(indent(this.block(r.slice(i+2,j-1),ty("void"),offset+i+2,debug)),"}");i=j;
        }
        continue;
      }
      const end=outside(r,";",i);
      if(end===r.length){
        need(result.name!=="void","unsupported tail");
        if(op==="match")lines.push(...this.match(r.slice(i),result));
        else lines.push("return "+this.check(r.slice(i),result)+";");
        done=true;break;
      }
      const text=this.statement(r.slice(i,end));
      if(debug||!op.startsWith("debug_assert")||r[i+1]!=="!")lines.push(text);
      i=end+1;
    }
    need(done===(result.name!=="void"),"missing indexed result");
    this.env=outer;
    return [...lines,...this.c.notes(offset+r.length+1)].join("\n");
  }
}
