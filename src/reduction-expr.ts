// Typed record construction, scalar subscripts, Option moves and complete
// iterator reductions. A subscript retains its write target until use.
import {outside,parts,type Row} from "./item-syntax";
import {value,type Scope,type Value} from "./ordered-expr";
import {ty,unify,type Ty} from "./ordered-types";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {recordInitializer} from "./record-syntax";
import type {Inputs,Layout} from "./reduction-inputs";
import {fieldType,indexedType,show} from "./reduction-types";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

export const nameOf=(id:string)=>id==="this"?"this_":typeName(id);
const bool=ty("bool"),unit=ty("void"),size=ty("usize");
type Place=Value&{take?:string};
export class ReductionExpr {
  env:Scope=new Map();
  usesSelf=false;
  constructor(readonly c:Inputs,readonly key:Ty,readonly owner?:Layout){}
  bind(id:string,t:Ty,mut=false,shadow=false){
    const name=nameOf(id),old=this.env.get(id);
    need(!this.c.names.has(id)&&(!old||shadow)&&!["index","expect","Some","None","Rows","Slots","iter_nodes","assert","debug_assert","debug_assert_eq","self"].includes(name),"shadowed indexed local "+id);
    const fresh=name+(old?"_":"");
    need(![...this.env.values()].some(v=>v.code===fresh),"overlapping indexed names");
    this.env.set(id,value(fresh,t,mut));return fresh;
  }
  get(id:string){
    const v=this.env.get(id);
    need(v,"unknown index local "+id);
    return v;
  }
  check(r:Row,t:Ty){
    const v=this.expr(r,t);unify(v.t,t);return v.code;
  }
  expr(r:Row,expected?:Ty):Place{
    const {key,c,owner}=this,head=r[0];
    if(r.length===1){
      if(head==="true"||head==="false")return value(head,bool);
      if(head==="self")this.usesSelf=true;
      return this.get(head);
    }
    if(r[0]==="&"&&r[1]==="mut"){
      const v=this.expr(r.slice(2));need(v.mut,"immutable place");return v;
    }
    if(head==="!")return value("!"+this.check(r.slice(1),bool),bool);
    for(const op of ["==","!="]){
      const i=outside(r,op);
      if(i===r.length)continue;
      const l=this.expr(r.slice(0,i));
      need(l.t.key||l.t.name==="bool","not a scalar comparison");
      return value(l.code+" "+op+"= "+this.check(r.slice(i+1),l.t),bool);
    }
    const either=shape(r,"if @flag { @e::@a } else { @e::@b }",{e:c.p.op});
    if(either){
      need(c.p.keys.includes(either.a)&&c.p.keys.includes(either.b),"unknown enum choice");
      return value(this.check([either.flag],bool)+" ? "+either.e+"."+either.a+" : "+either.e+"."+either.b,ty(c.p.op));
    }
    if(head===c.p.op&&r.length===3&&r[1]==="::"&&c.p.keys.includes(r[2]))return value(head+"."+r[2],ty(head));
    if(r[1]==="{"&&groupEnd(r,1)===r.length){
      const rec=head==="Self"?owner:c.records.get(head);
      need(rec&&(!rec.methods||rec===owner&&head==="Self"),"unsupported record construction");
      const t=ty(rec.name,key),fields=recordInitializer(r.slice(2,-1),rec.fields.keys()).fields;
      const items=fields.map(f=>{
        const code=this.check(f.value,fieldType(c,t,f.key));
        return f.shorthand&&code===f.key?code:f.key+": "+code;
      });
      const literal="{ "+items.join(", ")+" }";
      return value(head==="Self"?"new "+show(t)+"("+literal+")":literal,t);
    }
    const filled=shape(r,"DenseBitSet::new_filled(@n)");
    if(filled)return value("DenseBitSet.new_filled("+this.check([filled.n],size)+")",ty("DenseBitSet",key));
    if(expected?.name==="IndexVec"){
      const [k,inner]=expected.args;
      const none=shape(r,"IndexVec::from_fn_n(|_|None,@n)");
      if(none&&inner.name==="Option")return value("Slots.from_elem_n<"+show(k)+", "+show(inner.args[0])+">(None, "+this.check([none.n],size)+")",expected);
      const empty=shape(r,"IndexVec::from_fn_n(|_|vec![],@n)");
      if(empty&&inner.name==="Vec")return value("Rows.from_fn_n(_ => [], "+this.check([empty.n],size)+")",expected);
    }
    if(expected?.name==="Vec"&&shape(r,"vec![]"))return value("[]",expected);
    if(head==="Some"&&r[1]==="("&&groupEnd(r,1)===r.length){
      const v=this.expr(r.slice(2,-1));need(c.records.has(v.t.name),"unsupported optional value");
      return value("Some("+v.code+")",ty("Option",v.t));
    }
    const module=c.records.get(head);
    if(module?.methods&&r[1]==="::"&&r[3]==="("&&groupEnd(r,3)===r.length){
      const fn=module.methods.get(r[2]);
      need(fn&&!fn.receiver,"missing constructor");
      const args=parts(r.slice(4,-1),true);
      need(args.length===fn.params.length,"constructor arity");
      const code=args.map((arg,i)=>this.check(arg,indexedType(fn.params[i].type,c,key,module)));
      return value(head+"."+fn.name+"("+code.join(", ")+")",indexedType(fn.result,c,key,module));
    }
    let v:Place=this.get(head);
    for(let i=1;i<r.length;){
      const a=v.t.name,args=v.t.args;
      if(r[i]==="["){
        const end=groupEnd(r,i);
        need(a==="IndexVec"||a==="IndexSlice","invalid index place");
        const k=this.check(r.slice(i+1,end-1),args[0]),t=args[1],code=v.code;
        if(t.key)v=value("index("+code+", "+k+")",t);
        else{
          need(t.name==="Option"||t.name==="Vec","unsupported element");
          v=value(code+".at("+k+")",t,v.mut);
          if(v.mut&&t.name==="Option"){
            v.write=rhs=>code+".set("+k+", "+rhs+")";
            v.take=code+".take("+k+")";
          }
        }
        i=end;continue;
      }
      need(r[i]==="."&&i+1<r.length,"invalid place "+r.join(" "));
      const name=r[i+1];
      if(r[i+2]!=="("){
        if(v.code==="self")this.usesSelf=true;
        v=value(v.code+"."+name,fieldType(c,v.t,name),v.mut);i+=2;continue;
      }
      const end=groupEnd(r,i+2),params=parts(r.slice(i+3,end-1),true),no=!params.length;
      const method=c.records.get(a)?.methods?.get(name);
      if(method){
        need(method.receiver&&params.length===method.params.length&&(method.receiver==="shared"||v.mut||method.receiver==="value"),"invalid record call");
        const rec=c.records.get(a)!;
        const text=params.map((p,j)=>this.check(p,indexedType(method.params[j].type,c,key,rec)));
        v=value((v.code==="self"?"this":v.code)+"."+name+"("+text.join(", ")+")",indexedType(method.result,c,key,rec));
      }else if(a==="Option"&&name==="take"&&no&&v.take)v=value(v.take,v.t);
      else if(a==="Option"&&name==="as_ref"&&no&&r.slice(end,end+4).join("")===".unwrap()")v=value(v.code,v.t);
      else if(a==="Option"&&name==="is_none"&&no)v=value(v.code+" === None",bool);
      else if(a==="Option"&&(name==="unwrap"&&no||name==="expect"&&params.length===1&&params[0].length===1)){
        const msg=no?"":stringToken(params[0][0]);
        need(msg!==undefined,"unsupported panic input");
        v=value("expect("+v.code+(no?"":", "+JSON.stringify(msg))+")",args[0]);
      }else if(a==="DenseBitSet"&&name==="remove"&&params.length===1&&v.mut)
        v=value(v.code+".remove("+this.check(params[0],args[0])+")",bool);
      else if(a==="DenseBitSet"&&name==="is_empty"&&no)v=value(v.code+".is_empty()",bool);
      else if(a==="IndexVec"&&name==="len"&&no)v=value(v.code+".length",size);
      else if(a==="Vec"&&name==="push"&&params.length===1&&v.mut)
        v=value(v.code+".push("+this.check(params[0],args[0])+")",unit);
      else if(a==="Vec"&&name==="clear"&&no&&v.mut)v=value(v.code+".length = 0",unit);
      else throw SyntaxError("unknown indexed operation "+name+" on "+a);
      i=end;
    }
    return v;
  }
}
