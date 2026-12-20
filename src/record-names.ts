// Verify the actual expansion before grouping per-variant spellings. The
// selected arm may depend on an Option<char> or only on the receiver.
import type {Row} from "./item-syntax";
import {expandImports,importRules} from "./macro-imports";
import type {Catalog} from "./record-catalog";
import {characters} from "./record-catalog-choices";
import {indent,stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {matchRows,shape} from "./record-repetitions";
import {groupEnd} from "./rust";

function expanded(def:Row,call:Row){
  if(def[0]!=="macro_rules"||def[1]!=="!"||def[3]!=="{"||groupEnd(def,3)!==def.length||
     call[0]!==def[2]||call[1]!=="!"||call[2]!=="{"||groupEnd(call,2)!==call.length)
    throw SyntaxError("invalid local spelling rule");
  const rules=importRules(def.slice(4,-1),true);
  const tokens=expandImports(rules,call.slice(3,-1));
  if(!tokens)throw SyntaxError("unresolved spelling macro");
  return tokens;
}

function text(row:Row){
  const label=row.length===1?stringToken(row[0]):undefined;
  if(label===undefined)throw SyntaxError("expected a literal spelling");
  return JSON.stringify(label);
}

export class NameTable {
  id?:string;
  constructor(readonly scope:RecordScope,readonly def:Row|undefined,readonly catalog:Catalog){}

  render(body:Row,ids:Row,method:string,name:string,params:Row){
    const [out,,modifier]=ids;
    const head="function "+name+"(this: Reg, "+params.join(", ")+"): fmt.Result";
    const wrap=(lines:Row)=>name+": write_name,\ncustom: (function() {\n"+indent(lines.join("\n"))+"\n})(),";
    const keys=new Set(this.catalog.entries.map(e=>e.id));
    const rows:Row[]=[];
    if(this.def){
      const id=typeName(this.def[2]),local=typeName(body[1]);
      if([...ids,"row","names",id,local].some((v,i,a)=>a.indexOf(v)!==i)||[name,"self","Map","Object"].includes(id)||
         ["names","Map","Object"].includes(name)||modifier==="self"||
         !shape(body.slice(0,3),"let @local =",{local})||!this.scope.prelude("Some"))
        throw SyntaxError("invalid local name binding");
      const end=groupEnd(body,5),row=expanded(this.def,body.slice(3,end));
      const arms=matchRows(row,6);
      if(!arms||!shape(row.slice(0,6),"match (self,@arg)",{arg:modifier})||
         !shape(body.slice(end),"; @out.write_str(@local)",{out,local}))
        throw SyntaxError("invalid modified spelling match");
      const last=arms.pop();
      if(!last||last.pattern.join("")!=="_"||!shape(last.expr,"self.@method()",{method}))
        throw SyntaxError("unverified spelling fallback");
      const values=new Map<string,Map<string,string>>();
      for(const {pattern,expr} of arms){
        const key=pattern[3];
        if(!keys.has(key)||!shape(pattern.slice(0,5),"(@type::@key,",{type:this.catalog.item,key})||pattern.at(-1)!==")")
          throw SyntaxError("unknown modified variant "+key);
        const map=values.get(key)??new Map<string,string>(),test=pattern.slice(5,-1);
        let ch="_";
        if(test.join("")!=="_"){
          if(!shape(test.toSpliced(2,1,"c"),"Some(c)"))throw SyntaxError("invalid modifier pattern");
          ch=characters(["&","[",test[2],"]"]).slice(1,-1);
        }
        if(map.has(ch)||map.has("_"))throw SyntaxError("overlapping spelling alternatives");
        map.set(ch,text(expr));
        values.set(key,map);
      }
      const flags=values.size?[...values.values().next().value!.keys()]:[];
      if(flags.at(-1)!=="_")throw SyntaxError("missing default spelling");
      flags.pop();
      const columns=["value",...flags.map((flag,i)=>/^"[a-zA-Z]"$/.test(flag)?"on_"+flag[1]:"v"+i)];
      if(columns.includes(modifier))throw SyntaxError("conflicting spelling modifier");
      let select="";
      for(const [i,key] of flags.entries())select+=modifier+" === "+key+" ? "+columns[i+1]+" : ";
      for(const [key,row] of values){
        if(!row.has("_")||row.size!==flags.length+1||flags.some(id=>!row.has(id)))
          throw SyntaxError("inconsistent spelling modifiers");
        rows.push([memberName(key),"["+["_",...flags].map(k=>row.get(k)).join(", ")+"]"]);
      }
      this.id=id;
      return wrap([
        "function "+id+"(self: Reg, "+params[2]+") {",
        "    const row = names.get(self.row.$reg);",
        "    if (!row) return self."+method+"();",
        "    const ["+columns.join(", ")+"] = row;",
        "    return "+select+"value;",
        "}",
        head+" {",
        "    const "+local+" = "+id+"(this, "+modifier+");",
        "    return "+out+".write_str("+local+");",
        "}",
        "const names = new Map(Object.entries({",
        indent(rows.map(r=>r.join(": ")+",").join("\n")),
        "}));",
        "return "+name+";",
      ]);
    }
    if(body[0]==="macro_rules"){
      const end=groupEnd(body,3),id=typeName(body[2]);
      if([...ids,name,"Map","Object"].includes(id))throw SyntaxError("conflicting spelling macro");
      const call=expanded(body.slice(0,end),body.slice(end));
      const arms=matchRows(call.slice(4,-1),2);
      if(!arms||!shape(call.slice(0,6),"@out.write_str(match self",{out})||call.at(-1)!==")")
        throw SyntaxError("invalid name lookup expansion");
      for(const {pattern,expr} of arms){
        const m=shape(pattern,"Self::@key");
        if(!m||!keys.delete(m.key))throw SyntaxError("unknown or duplicate spelling variant");
        rows.push([memberName(m.key),text(expr)]);
      }
      if(!rows.length||keys.size)throw SyntaxError("incomplete spelling match");
      this.id=id;
      return wrap([
        head+" {",
        "    return "+out+".write_str("+id+".get(this.row.$reg)!);",
        "}",
        "const "+id+" = new Map(Object.entries({",
        indent(rows.map(r=>r.join(": ")+",").join("\n")),
        "}));",
        "return "+name+";",
      ]);
    }
    throw SyntaxError("unsupported formatting body");
  }
}
