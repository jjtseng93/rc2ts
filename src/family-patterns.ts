import {ensure} from "./body-inputs";
import {readPattern,type Pattern} from "./body-pattern";
import type {Arm,Expr,Path} from "./body-syntax";
import {ident} from "./body-values";
import {FamilyData} from "./family-data";
import {indent} from "./record-code";

export type Value={code:string;type:string;dynamic?:boolean;shared?:boolean;payload?:"indexed"|"named"};
export type Locals=Map<string,Value>;
export function path(p:Path){
  ensure(!p.qualifier&&!p.args.some(a=>a.length),"unsupported specialized family path");
  return p.segments;
}
function children(p:Pattern){return p.kind==="or"?p.items:[p];}
type Test={key:string;tag:string;index?:number;inner?:Test;fields?:string[];named?:boolean;args:string[];vars:Locals};
export class FamilyPatterns{
  constructor(readonly data:FamilyData){}
  private use(name:string){this.data.types.imports.add(name+"@cases");return name;}
  private branch(p:Pattern,v:Value,vars:Locals,capture=false):Test{
    ensure(v.dynamic&&(p.kind==="ctor"||p.kind==="path"),"expected an input variant");
    const segments=path(p.path),c=this.data.variant(v.type,segments);
    const out:Test={tag:c.name,index:c.index,key:JSON.stringify(segments.join("::")),args:[],vars:new Map(vars)};
    if(p.kind==="path"){
      ensure(c.form==="unit","missing variant fields");
      return out;
    }
    ensure(c.form==="tuple","expected a tuple variant");
    if(p.items.length===1&&p.items[0].kind==="rest")return out;
    ensure(p.items.length===c.fields.length,"wrong variant arity");
    for(const [i,item] of p.items.entries()){
      if(item.kind==="wild")continue;
      const f=this.data.field(c,i);
      if(item.kind==="binding"){
        const name=ident(item.name);
        ensure(i<2&&!item.sub&&!item.mutable&&!item.byRef&&!item.pinned&&!out.args.includes(name),
          "invalid payload binding");
        if(i===1&&!out.args.length)out.args.push("_");
        out.args.push(name);
        if(f.name==="value")out.named=true;
        out.vars.set(item.name,{type:f.type,code:capture?name:v.code+'.'+f.name,dynamic:true,
          payload:c.index!==undefined?"indexed":f.name==="value"?"named":undefined});
      }else{
        ensure(!i&&!out.inner&&f.name==="_0","unsupported nested alternative");
        out.inner=this.branch(item,{type:f.type,code:"",dynamic:true},vars);
        out.fields=this.data.variants(f.type).map(c=>c.name);
        ensure(!out.inner.args.length&&!out.inner.inner,"deeply nested binding");
      }
    }
    return out;
  }
  private test(v:Value,t:Test){
    if(t.inner)return this.use("at")+"("+t.key+", "+t.inner.key+", "+v.code+")";
    return this.use("is")+"("+t.key+", "+(t.index===undefined?"":t.index+", ")+v.code+")";
  }
  condition(p:Pattern,v:Value,vars:Locals,yes?:(bindings:Locals)=>string,no?:string){
    const tests=children(p).map(q=>this.branch(q,v,vars,no!==undefined));
    if(yes){
      const t=tests[0];
      ensure(tests.length===1&&!t.inner,"unsupported alternative binding");
      if(no!==undefined){
        if(t.index!==undefined){
          ensure(t.args.length===1&&yes(t.vars)==="SomeAt("+t.args[0]+")"&&no==="None",
            "expected an optional ordinal payload");
          return this.use("ifAt")+"("+t.key+", "+t.index+", "+v.code+", SomeAt) ?? None";
        }
        const args=t.args.length===1?t.args[0]:"("+t.args.join(", ")+")";
        return this.use(t.named?"ifValue":"ifLet")+"("+t.key+", "+v.code+", "+args+" => "+yes(t.vars)+", () => "+no+")";
      }
      return this.test(v,t)+" ? "+yes(t.vars)+" : false";
    }
    ensure(tests.every(t=>!t.args.length),"unexpected guard binding");
    return tests.map(t=>this.test(v,t)).join(" || ");
  }
  match(v:Value,arms:Arm[],vars:Locals,render:(body:Expr,args:Locals)=>string){
    const missing=new Set(this.data.variants(v.type).map(c=>c.name));
    const nested=new Map<string,Set<string>>();
    let fallback:Expr|undefined,grouped=false;
    const branches:{tests:Test[];body:Expr}[]=[];
    for(const a of arms){
      ensure(!a.attrs.length&&!a.guard&&!fallback,"unsupported guarded or unreachable family arm");
      const p=readPattern(a.pattern);
      if(p.kind==="wild"){fallback=a.body;continue;}
      const tests=children(p).map(q=>this.branch(q,v,vars));
      for(const t of tests){
        ensure(missing.has(t.tag),"redundant family arm");
        if(t.inner){
          const cases=nested.get(t.tag)??new Set(t.fields);
          ensure(cases.delete(t.inner.tag),"duplicate nested variant");
          nested.set(t.tag,cases);
          if(!cases.size)missing.delete(t.tag);
          grouped=true;
        }else{
          ensure(!nested.has(t.tag),"overlapping family alternatives");
          missing.delete(t.tag);
        }
      }
      if(tests.length>1)grouped=true;
      branches.push({body:a.body,tests});
    }
    ensure(fallback||!missing.size,"incomplete family match");
    const cases=branches.map(a=>{
      const t=a.tests[0];
      ensure(a.tests.length===1||a.tests.every(t=>!t.args.length),"unsupported grouped binding");
      const body=render(a.body,t.vars);
      const test=a.tests.length>1&&a.tests.every(t=>!t.inner&&t.index===undefined)
        ?this.use("matches")+"("+v.code+", "+a.tests.map(t=>t.key).join(", ")+")"
        :a.tests.map(t=>this.test(v,t)).join(" ||\n    ");
      return {test,body};
    });
    if(!fallback)this.data.types.imports.add("unreachable@compat");
    if(!fallback&&!grouped&&cases.every(c=>/^return [^;\n]+;$/.test(c.body))){
      return "return "+cases.map(c=>c.test+" ? "+c.body.slice(7,-1)+" :\n    ").join("")+"unreachable();";
    }
    const lines=cases.map(({body,test})=>"if ("+test+")"+(body.includes("\n")?" {\n"+indent(body)+"\n}":" "+body));
    lines.push(fallback?render(fallback,vars):"return unreachable();");
    return lines.join("\n");
  }
}
