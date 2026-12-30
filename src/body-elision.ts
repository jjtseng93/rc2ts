// Give each written '_ in an input path its own late-bound region, before
// substituting Self or the impl's arguments. A placeholder in the caller's
// receiver must never turn into a fresh parameter of the selected method.
import type {FnItem} from "./body-declarations";
import type {BodyParam,BodyType} from "./body-type";
import type {Term} from "./body-values";

export function inputRegions(fn:FnItem,outer:ReadonlyMap<string,unknown>):FnItem{
  if(fn.params.some(p=>p.kind!=="lifetime")||fn.result?.row.includes("_")||
      !fn.args.some(a=>a.type.row.includes("_")&&a.type.row.includes("'")))return fn;
  const params:BodyParam[]=[],taken=new Set(fn.row);
  let next=0,nested=false;
  function fresh(){
    let name:string;
    do name="in"+next++;
    while(taken.has(name)||outer.has("$"+name));
    params.push({kind:"lifetime",name,row:["'",name],attrs:[],bounds:[]});
    return name;
  }
  function lift(t:BodyType):BodyType{
    switch(t.kind){
      case "group":return {...t,inner:lift(t.inner)};
      case "reference":return {...t,target:lift(t.target)};
      case "tuple":return {...t,items:t.items.map(lift)};
      case "slice":case "array":return {...t,element:lift(t.element)};
      case "path":{
        const p=t.path;
        if(p.qualifier||p.call||p.args.slice(0,-1).some(g=>g.length))return t;
        return {...t,path:{...p,args:p.args.map(g=>g.map(a=>
          a.kind==="lifetime"&&a.name==="_"?{...a,name:fresh()}:
          a.kind==="type"?{...a,type:lift(a.type)}:a))}};
      }
      // A callable or trait bound can introduce a separate binder. Keep
      // the original signature while such a bound still contains holes.
      case "fn":case "impl":case "dyn":
        if(t.row.some((v,i)=>v==="'"&&t.row[i+1]==="_"))nested=true;
        return t;
      default:return t;
    }
  }
  const args=fn.args.map(a=>({...a,type:lift(a.type)}));
  return params.length&&!nested?{...fn,args,params:[...fn.params,...params]}:fn;
}

// A native API can erase a region completely. Do not leave a phantom
// parameter in that API's TypeScript declaration.
export function usedRegions(params:BodyParam[],args:Term[]){
  const used=new Set<string>();
  function visit(v:Term){
    if(v.region&&v.parameter)used.add(v.name);
    v.args.forEach(visit);
  }
  args.forEach(visit);
  return params.map(p=>"$"+p.name).filter(k=>used.has(k));
}
