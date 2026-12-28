// Unit and record variants: the type declaration remains next to the
// enum's consumers. Compute one property order from the entire declaration,
// so a tag switch always reads payload fields at their own fixed offsets.
import {typeName,variants} from "./record-fields";
import {need} from "./traversal-model";
import type {Row} from "./item-syntax";

export function recordOperations(body:Row,op:string,path:string){
  const cases=variants(body),slots=new Set<string>(),tags:string[]=[],declarations:string[]=[];
  for(const [name,{tuple,fields}] of cases){
    need(!tuple&&typeName(name)!=="kind","expected a unit or named operation");
    tags.push(name+": "+JSON.stringify(name));
    const labels:string[]=[];
    for(const [label,field] of fields??[]){
      need(typeName(label)!=="tag"&&!field.vis,"invalid operation field");
      slots.add(label);
      labels.push(label+": "+typeName(field.type[0]));
      need(field.type.length===1,"expected single-name field type");
    }
    declarations.push("    "+name+": "+(fields?"{ "+labels.join(", ")+" }":"[]")+",");
  }
  const constructors:string[]=[];
  for(const [name,{fields}] of cases){
    const items=["tag: "+JSON.stringify(name),...[...slots].map(k=>fields?.has(k)?k:k+": undefined")];
    const value="{ "+items.join(", ")+" } as const";
    constructors.push(fields?"    "+name+"({ "+[...fields.keys()].join(", ")+" }: Fields<"+JSON.stringify(name)+">) {\n        return "+value+";\n    },":
      "    "+name+": "+value+",");
  }
  return {
    declaration:`export type ${op} = Cases<{
${declarations.join("\n")}
}>;
const ${op} = Operations;`,
    api:`import type { ${op} as Op } from ${JSON.stringify(path)};
type Fields<K extends Op["tag"]> = Omit<Extract<Op, {tag: K}>, "tag">;
export const Operations = {
    kind: { ${tags.join(", ")} } as const,
${constructors.join("\n")}
};
`,
  };
}
