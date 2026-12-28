// Compile exhaustive matches over a product of fieldless enums and
// optional values. Patterns can overlap; the first matching arm wins.
import {ensure} from "./body-inputs";
import {parts,type Row} from "./item-syntax";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";

export type Subject={type:string;ts:string};
export type Domains={
  domains:Map<string,string[]>;
  variant(path:Row):{type:string;name:string}|undefined;
};
export function tupleCases(subjects:Subject[],patterns:Row[],view:Domains){
  let values:string[][]=[[]];
  for(const {type} of subjects){
    const domain=type.startsWith("?")?["Some","None"]:view.domains.get(type);
    ensure(domain?.length&&values.length*domain.length<=1024,"unsupported tuple domain");
    values=values.flatMap(xs=>domain.map(x=>[...xs,x]));
  }
  const arms=patterns.map(pattern=>{
    const tests:Row=[],bindings=new Map<string,Subject>();
    for(let i=0;i<pattern.length;){
      ensure(pattern[i]==="(","expected tuple pattern");
      const j=groupEnd(pattern,i),entries=parts(pattern.slice(i+1,j-1));
      ensure(entries.length===subjects.length,"tuple arity");
      const guards:Row=[];
      const row=entries.map((p,k)=>{
        const {ts,type}=subjects[k];
        if(shape(p,"_"))return;
        if(type.startsWith("?")){
          const some=shape(p,"Some(@id)");
          if(some){
            ensure(!bindings.has(some.id)&&i===0&&j===pattern.length,"ambiguous option binding");
            bindings.set(some.id,{type:type.slice(1),ts});
          }
          const none=shape(p,"None");
          ensure(some||none||shape(p,"Some(_)"),"invalid optional pattern");
          guards.push(ts+(none?" === null":" !== null"));return none?"None":"Some";
        }
        const v=view.variant(p.filter(t=>t!=="::"));
        ensure(v?.type===type&&view.domains.get(type)?.includes(v.name)&&p.every((t,n)=>n%2===0||t==="::"),"unresolved enum pattern");
        guards.push(ts+" === "+JSON.stringify(v.name));return v.name;
      });
      const left=values.filter(xs=>!row.every((v,k)=>v===undefined||v===xs[k]));
      ensure(left.length<values.length,"unreachable pattern");
      values=left;tests.push(guards.join(" && ")||"true");
      i=j;
      if(i<pattern.length)ensure(pattern[i++]==="|"&&i<pattern.length,"expected alternate pattern");
    }
    ensure(tests.length,"missing tuple alternative");
    return {test:tests.join(" || "),bindings};
  });
  ensure(!values.length,"incomplete tuple match");
  return arms;
}
