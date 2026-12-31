// Offsets are token positions within an individual function body. A
// method's caller is the method identifier, even in a chain split over
// several lines. A tracked function forwards the caller's location.
import type {FnItem} from "./body-declarations";
import type {Expr} from "./body-syntax";
import {ensure} from "./body-inputs";
import {functionHeader,type Row} from "./item-syntax";
import {rustTokens} from "./rust";

export class BodyLocations{
  private readonly offsets:number[]=[];
  private readonly tokens:Row;
  private readonly bases=new WeakMap<FnItem,number>();
  readonly sites:Row=[];
  constructor(readonly path:string|undefined,private readonly source:string){
    this.tokens=rustTokens(source,false,this.offsets);
  }
  private body(fn:FnItem){
    const cached=this.bases.get(fn);
    if(cached!==undefined)return cached;
    const {row}=fn,start=row.indexOf("fn",fn.start),head=functionHeader(row,start);
    ensure(head&&row[head.body]==="{","expected body of "+fn.name);
    const all=this.tokens;
    const first=all.flatMap((t,i)=>t===fn.name&&i>=start+1&&all[i-1]==="fn"&&
      row.every((word,j)=>all[i-start-1+j]===word)?[i-start-1]:[]);
    ensure(first.length===1,"ambiguous source range of "+fn.name);
    const base=first[0]+head.body+1;
    this.bases.set(fn,base);
    return base;
  }
  site(fn:FnItem,call:Extract<Expr,{kind:"call"}>){
    const expr=call.callee;
    const index=this.body(fn)+(expr.kind==="field"?expr.base.end+1:expr.at);
    const offset=this.offsets[index];
    ensure(this.path&&!/^(?:[/\\]|[a-zA-Z]:)/.test(this.path)&&offset!==undefined&&
      (expr.kind!=="field"||this.tokens[index]===expr.key),"missing source location");
    const lines=this.source.slice(0,offset).split("\n");
    const column=Array.from(lines.at(-1)!).length+1,key=this.sites.length;
    this.sites.push("Location.caller("+JSON.stringify(this.path)+", "+lines.length+", "+column+")");
    return "at["+key+"]";
  }
}
