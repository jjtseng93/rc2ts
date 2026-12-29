import {groupEnd,tsName} from "./rust";
import type {vectorCopy} from "./vector-wrapper";

type Copy=NonNullable<ReturnType<typeof vectorCopy>>;
export type DisplayRecord={
  record:string; wrapper:string; fields:Map<string,string>; copy:Copy;
  enums:Map<string,string[]>;
};

// The second impl moves the other fields without cloning. The display
// implementation must delegate to Debug with the same receiver and writer.
export function displayRecord(tokens:string[],start:number,model:DisplayRecord) {
  const {record,copy,fields}=model;
  const {key,signature,values}=copy;
  const method=tokens[start+5],arg=tokens[start+9];
  if (fields.get(key)!=="isize" || tokens[start+2]!=="{" ||
      ![method,arg].every(s=>s && /^[A-Za-z_]\w*$/.test(s) && tsName(s)===s &&
        !["constructor","__proto__","toString","self","_"].includes(s)) ||
      fields.has(method) || arg===key || arg===record) return;
  const middle=groupEnd(tokens,start+2);
  const arms=tokens.indexOf("=>",start);
  const pattern=tokens[arms+3];
  if (!pattern || !/^[a-zA-Z_]\w*$/.test(pattern) || ["_",arg,"self"].includes(pattern)) return;
  const moved=[...fields.keys()].filter(field=>field!==key);
  const parts=moved.map(field=>field+" : self . "+field);
  const head="impl "+record+" { pub fn "+method+" ( self , "+arg+" : isize ) -> Self { let "+key+
    " = match self . "+key+" { - 1 => "+arg+" , "+pattern+" => "+arg+" + "+pattern+
    " , } ; Self { "+[...parts,key].join(" , ")+" } } }";
  if (tokens.slice(start,middle).join(" ")!==head || tokens[middle+6]!=="{") return;
  const end=groupEnd(tokens,middle+6),writer=tokens[middle+13];
  if (!writer || !/^[a-zA-Z_]\w*$/.test(writer) || tsName(writer)!==writer || ["self","fmt","_"].includes(writer)) return;
  const display="impl fmt :: Display for "+record+" { fn fmt ( & self , "+writer+
    " : & mut fmt :: Formatter < ' _ > ) -> fmt :: Result { < Self as fmt :: Debug > :: fmt ( self , "+writer+" ) } }";
  if (tokens.slice(middle,end).join(" ")!==display) return;
  const init=moved.map(field=>field+": self."+field);
  return {end,code:[
    "export class "+record+" extends fmt."+record+" {",
    "    static "+signature+" {",
    "        return new "+record+"({ "+values.join(", ")+" });",
    "    }",
    "    "+method+"("+arg+": isize): "+record+" {",
    "        const self = this;",
    "        let "+key+" = self."+key+" === -1 ? "+arg+" : "+arg+" + self."+key+";",
    "        return new "+record+"({ "+[...init,key].join(", ")+" });",
    "    }",
    "}",
    "",
    "fmt.implDisplay({ "+[model.wrapper,record,...model.enums.keys()].join(", ")+" }, {",
    "    fmt(self: "+record+", "+writer+": fmt.Formatter): fmt.Result {",
    "        return fmt.Debug.fmt(self, "+writer+");",
    "    }",
    "});",
  ].join("\n")};
}

// Derive the JS record constructor and Debug field order from the Rust
// declaration. Import types only: importing the derived classes first must
// not evaluate a subclass before its base. The main module supplies values
// when it registers the trait implementation.
export function deriveDisplay(model:DisplayRecord,source:string,imports:string[]) {
  const {record,wrapper,fields,enums}=model;
  // vectorCopy checks that each field is a scalar, an ordinal enum or
  // the recursive vector. Clone through the actual constructor so that
  // the derived path does not require a second visit via the user method.
  const declarations:string[]=[],assignments:string[]=[],debug:string[]=[],clone:string[]=[];
  for (const [key,type] of fields) {
    const ty=type==="isize" || type==="usize" ? type : "ast."+type;
    declarations.push(key+": "+ty+";");
    const variants=enums.get(type);
    const ordinal=variants&&variants.length<=0x8000_0000;
    assignments.push("        this."+key+" = data."+key+(ordinal?" | 0":"")+";");
    clone.push(key+": t."+key+(type===wrapper?".clone()":""));
    const label=(debug.length ? ", " : record+" { ")+key+": ";
    if (type===wrapper) {
      debug.push('        f.text += "'+label+wrapper+'([";',
        '        {','            let sep = "";',
        '            for (const item of self.'+key+'.v) {',
        '                f.text += sep;', '                Debug.fmt(item, f);',
        '                sep = ", ";','            }','        }','        f.text += "])";');
    } else {
      const expr=enums.has(type) ? "debug"+type+"(self."+key+")" : "self."+key;
      debug.push('        f.text += "'+label+'" + '+expr+';');
    }
  }
  const lines=[
    'import type * as ast from '+JSON.stringify(source)+';',
    'import { Vec, isize, usize } from "@rc2ts/compat";',
    ...imports,"",
    "export type Result = void;",
    'export class Formatter { text = ""; }',
    "export interface Display<T> { fmt(self: T, f: Formatter): Result }","",
    "type Bindings = Pick<typeof ast, "+[wrapper,record,...enums.keys()].map(id=>JSON.stringify(id)).join(" | ")+">;",
    "let bindings: Bindings;",
    "let display: Display<ast."+record+">;",
    "export function implDisplay(types: Bindings, impl: Display<ast."+record+">) {",
    "    bindings = types;",
    "    display = impl;",
    "}","",
    "export class "+wrapper+" extends Vec.Box<ast."+record+"> {",
    "    clone(): ast."+wrapper+" {",
    "        const out: ast."+record+"[] = [];",
    "        for (const t of this.v) {",
    '            if (!(t instanceof bindings.'+record+')) throw TypeError("expected '+record+'");',
    "            out.push(new bindings."+record+"({ "+clone.join(", ")+" }));",
    "        }",
    "        return new bindings."+wrapper+"(out);",
    "    }","}","",
    "export class "+record+" {",
    ...declarations.map(line=>"    "+line),
    "    constructor(data: { "+declarations.join(" ")+" }) {",
    ...assignments,
    "    }",
    "    toString(this: ast."+record+") {",
    "        const f = new Formatter();",
    "        display.fmt(this, f);",
    "        return f.text;",
    "    }","}","",
    "export const Debug = {",
    "    fmt(self: ast."+record+", f: Formatter): Result {",
    ...debug,'        f.text += " }";',"    }","};",
  ];
  for (const [name,members] of enums) {
    lines.push("","function debug"+name+"(item: ast."+name+") {","    switch (item) {");
    for (const member of members) lines.push("        case bindings."+name+"."+member+": return "+JSON.stringify(member)+";");
    lines.push("    }","}");
  }
  return lines.join("\n")+"\n";
}
