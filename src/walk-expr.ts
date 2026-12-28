import {sameBinding} from "./input-shapes";
import {outside,parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {pathAt,typeName,type Field} from "./record-fields";
import {shape} from "./record-repetitions";
import {recordInitializer} from "./record-syntax";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {indexOrigin} from "./visitor-records";
import {WalkPatterns} from "./walk-pattern";
import {actual,enumChoices,unit,member,slots,ty,value,type Type,type Value,type Env} from "./walk-types";

export abstract class WalkExpressions extends WalkPatterns {
  readonly adapters=new Set<string>();
  readonly uses=new Set<string>();
  readonly calls=new Set<string>();
  abstract visit(k:string):void;
  private init(t:Type,fields:Map<string,Field>,r:Row,env:Env){
    const init=recordInitializer(r,fields.keys());
    need(!init.base,"unexpected record update");
    const code=init.fields.map(({key,value,shorthand})=>{
      const x=this.expr(value,env,this.sub(t,fields.get(key)!.type));
      return shorthand&&key===x.code?key:key+": "+x.code;
    });
    return "{ "+code.join(", ")+" }";
  }
  private construct(k:string,tag:string,row:Row,env:Env){
    const {a}=this.w,t=this.type([k]),b=this.select(t,"context");
    need(b.owner===this.scope&&b.kind==="enum","unexpected context "+k);
    const v=enumChoices(b).get(tag);
    need(v,"unexpected context tag "+tag);
    const inside=row.slice(1,-1);
    let data:string|undefined;
    if(v.fields){
      need(row[0]==="{"&&groupEnd(row,0)===row.length,"expected context record");
      data=this.init(t,v.fields,inside,env);
    }else if(v.tuple){
      const args=parts(inside,true);
      need(row[0]==="("&&groupEnd(row,0)===row.length&&args.length===1&&v.tuple.length===1,"expected context payload");
      data=this.expr(args[0],env,this.sub(t,v.tuple[0])).code;
    }else need(!row.length,"unexpected context payload");
    return value(data?k+"."+tag+"("+data+")":unit(b,tag),t);
  }
  private factory(k:string,key:string,r:Row,env:Env){
    const t=this.type([k]),b=actual(t),cap=shape(member(b,key),"fn @k(@span:@ty)->Self{@rec{@span,@field:@origin}}",{k:key,rec:k});
    need(cap&&b.owner===this.w.root,"unsupported visitor constructor");
    const f=slots(b).get(cap.field),origin=f&&indexOrigin(b.owner,f.type[0]);
    need(f&&f.type.length===1&&origin?.name===cap.origin&&slots(b).get(cap.span)?.type.join("")===cap.ty,"unexpected source origin");
    if(!this.adapters.has(k)){
      this.adapters.add(k);
      this.extras.push({source:origin.source+"\nimpl "+k+" { pub "+member(b,key).join(" ")+" }",
        ts:origin.ts+"\nexport const "+k+" = {\n    "+key+"("+cap.span+": "+cap.ty+"): "+k+" { return { "+cap.span+", "+cap.field+": "+cap.origin+" }; },\n};"});
    }
    const x=this.expr(r,env,this.type([cap.ty]));
    return value(k+"."+key+"("+x.code+")",t);
  }
  private bodyCall(v:Value,key:string){
    const {a}=this.w,b=actual(v.t),m=member(b,key);
    const cap=shape(m,"fn @key(&self)->@ty<'@life>{self.@field[@origin].@slot}",{key,life:a.life,field:a.declarations});
    need(cap&&b.name===a.bodyType&&indexOrigin(b.owner,a.index)?.name===cap.origin,"invalid indexed body accessor");
    const storage=this.field(v,cap.field),seq=this.sequence(storage.t);
    const input=value("self."+cap.field+"["+cap.origin+"]",seq.args[1]);
    const output=this.field(input,cap.slot),t=this.type([cap.ty,"<","'",a.life,">"]);
    this.check(output,t);
    if(!this.adapters.has(key)){
      this.adapters.add(key);
      this.extras.push({source:"impl<'"+a.life+"> "+a.bodyType+"<'"+a.life+"> { pub "+m.join(" ")+" }",
        ts:"export function "+key+"<$"+a.life+">(self: "+a.bodyType+"<$"+a.life+">) { if ("+cap.origin+" >= self."+cap.field+".length) throw RangeError(\"index out of bounds\"); return "+output.code+"; }"});
    }
    return value(key+"("+v.code+")",t);
  }
  expr(r:Row,env:Env,want?:Type):Value{
    const result=this.parse(r,env,want);
    return want?this.check(result,want):result;
  }
  private parse(r:Row,env:Env,want?:Type):Value{
    const {a}=this.w,k=r[0];
    if(k==="&"||k==="*")return this.expr(r.slice(1),env,want);
    if(k==="0"&&r.length===1)return value("0",this.scalar("usize"));
    if(k==="match"){
      const open=outside(r,"{",1);
      need(groupEnd(r,open)===r.length,"match expression suffix");
      const v=this.expr(r.slice(1,open),env);
      let result=want;
      const code=this.match(r.slice(open+1,-1),v,env,(body,locals)=>{
        const x=this.expr(body,locals,result);result??=x.t;return x.code;
      },true);
      need(result,"missing match result");this.uses.add("unreachable");
      return value(code,result);
    }
    if(r[1]==="::"){
      const name=typeName(r[2]);
      if(k===a.location&&name===a.start&&r.length===3)return value(k+"."+name,this.type([k]));
      if(this.scope.find([k])?.kind==="struct"){
        need(r[3]==="("&&groupEnd(r,3)===r.length,"invalid associated call");
        return this.factory(k,name,r.slice(4,-1),env);
      }
      return this.construct(k,name,r.slice(3),env);
    }
    if(r[1]==="{"){
      const t=this.type([k]);
      need(t.name===a.location&&groupEnd(r,1)===r.length,"invalid record literal");
      return value(this.init(t,slots(actual(t)),r.slice(2,-1),env),t);
    }
    if(k==="self"){
      need(r[1]==="."&&r[3]==="("&&groupEnd(r,3)===r.length,"invalid visitor call");
      const fn=this.w.items.get(r[2]),args=parts(r.slice(4,-1),true);
      need(fn&&fn.params.length===args.length,"missing visitor method "+r[2]);
      const values=args.map((arg,i)=>this.expr(arg,env,this.type(fn.params[i].type)).code);
      // Retain the tuple lvalue for mutable overrides. Replacing a bound
      // local would leave the old enum payload in the original statement.
      if(fn.name==="visit_assign"){
        const [place,rvalue]=args.map(arg=>arg.length===1&&env.get(arg[0]));
        need(place&&rvalue&&place.tuple&&place.tuple===rvalue.tuple,"unrelated assignment operands");
        values.push(place.tuple);
      }
      this.visit(fn.name);return value((env.has("self")?"self.":"this.")+fn.name+"("+values.join(", ")+")",ty("void"));
    }
    if(k==="assert_eq"&&r[1]==="!"){
      const args=parts(r.slice(3,-1),true);
      need(this.scope.prelude(k)&&r[2]==="("&&groupEnd(r,2)===r.length&&args.length===3&&args[2].length===1,"invalid assertion");
      const lhs=this.expr(args[0],env),rhs=this.expr(args[1],env,lhs.t),text=stringToken(args[2][0]);
      need(lhs.t.binding?.indexType&&text!==undefined,"expected index assertion");this.uses.add(k);
      return value(k+"("+lhs.code+", "+rhs.code+", "+JSON.stringify(text)+")",ty("void"));
    }
    let x=env.get(k);
    if(!x&&r.length===1&&indexOrigin(this.w.root,a.index)?.name===k){this.adapters.add(k);return value(k,this.type([a.index]));}
    need(x,"missing visitor input "+k);
    for(let i=1;i<r.length;){
      if(r[i]==="["){
        const end=groupEnd(r,i),t=this.sequence(x.t);
        need(t.name===a.vector,"expected indexed storage");
        const arg=this.expr(r.slice(i+1,end-1),env,t.args[0]);
        need(arg.range===x.code,"unproven indexed access");
        x=value(x.code+"["+arg.code+"]",t.args[1]);i=end;
      }else{
        need(r[i]==="."&&r[i+1],"unexpected visitor operation "+r.slice(i).join(""));
        const key=r[i+1];i+=2;
        if(r[i]==="("){
          need(r[i+1]===")","unsupported receiver call");
          x=this.bodyCall(x,key);i+=2;
        }else x=this.field(x,key);
      }
    }
    return x;
  }
}
