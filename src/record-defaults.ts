import { tsName } from "./rust";

export type FieldDefault={type:string;value:string};
export type RecordFactory={fields:Map<string,FieldDefault>;source:string};

// Require the complete layout. In particular, a field initializer overrides
// the default of the field's type when #[derive(Default)] builds the record.
export function defaultFields(body:string[],collection:(name:string,element:string)=>FieldDefault|undefined) {
  const fields=new Map<string,FieldDefault>();
  for (let i=0;i<body.length;) {
    if (body[i++]!=="pub") return;
    const name=body[i++];
    if (!/^\w+$/.test(name) || name==="__proto__" || fields.has(name) || body[i++]!==":") return;
    const type=body[i++];
    if (type==="bool") {
      let value="false";
      if (body[i]==="=") {
        i++;
        value=body[i++];
        if (value!=="true" && value!=="false") return;
      }
      fields.set(name,{type:"boolean",value});
    } else {
      if (body[i++]!=="<") return;
      const element=body[i++];
      if (body[i++]!==">") return;
      const field=collection(type,element);
      if (!field) return;
      fields.set(name,field);
    }
    if (i<body.length && body[i++]!==",") return;
  }
  return fields.size ? fields : undefined;
}

export function recordFactory(name:string,base:string,fields:Map<string,FieldDefault>,derived:boolean):RecordFactory {
  if (tsName(name)!==name) throw new SyntaxError("建構型別名稱衝突 "+name);
  const shape="$"+name+"Fields";
  const source=[
    "type "+shape+" = {",
    ...[...fields].map(([id,f])=>"    "+id+": "+f.type+";"),
    "};",
    "export type "+name+" = "+base+" & "+shape+";",
    ...(derived ? [
      "export const "+name+" = {",
      "    default(): "+name+" {",
      "        const fields: "+shape+" = {",
      ...[...fields].map(([id,f])=>"            "+id+": "+f.value+","),
      "        };",
      "        return fields as "+name+";",
      "    },",
      "};",
    ] : [
      "export function "+name+"(fields: "+shape+"): "+name+" {",
      "    return fields as "+name+";",
      "}",
    ]),
  ].join("\n");
  return {fields,source};
}
