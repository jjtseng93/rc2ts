// The three data-carrying enums retain their declarations in the translated
// module. Constructor glue below is parameterized by the actual Rust tags.
import type {Entry} from "./associated-impl-syntax";
import {read,inside} from "./choice-head";
import {parts,type Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {matchRows} from "./record-repetitions";
import {need} from "./traversal-model";
import {decodeRustString} from "./unescape";

export function literal(row:Row){
  need(row?.length===1,"expected string literal");
  const raw=/^r(#*)"(.*)"\1$/su.exec(row[0]);
  if(raw)return raw[2];
  need(row[0].startsWith('"')&&row[0].endsWith('"'),"expected quoted text");
  return decodeRustString(row[0].slice(1,-1));
}

export function variants(entry:Entry,name:string,copy:boolean,field?:string){
  const prefix=copy?"Copy,Clone,":"Clone,";
  const a=read(entry.d.row,"#[derive("+prefix+"PartialEq,Eq,Debug)]pub enum "+name+" @@tags");
  const unit:Row=[],tags:Row=[];
  let data="";
  for(const part of parts(inside(a.tags))){
    const tag=typeName(part[0]);
    need(!tags.includes(tag),"unique variant");
    tags.push(tag);
    if(part.length===1)unit.push(tag);
    else{
      need(field&&!data,"one payload variant");
      read(part,"@tag("+field+")");
      data=tag;
    }
  }
  need(unit.length&&!!field===!!data,"enum shape");
  return {tags,unit,data};
}
export type Tags=ReturnType<typeof variants>;

export function styleMethods(entry:Entry,style:Tags){
  const body=read(entry.d.row,"impl Style {pub fn as_slice(self)->&'static str {match self @@arms}}");
  const arms=matchRows(["match","self",...body.arms],2),todo=new Set(style.tags),out:Row=[];
  need(arms,"style match");
  for(const {pattern,expr} of arms){
    for(let i=0;i<pattern.length;){
      let j=pattern.indexOf("|",i);if(j<0)j=pattern.length;
      const tag=pattern[i+2];
      need(todo.delete(tag),"exhaustive style variants");
      read(pattern.slice(i,j),tag===style.data?"Style::@tag(_)":"Style::@tag");
      out.push("            case Styles."+tag+":");
      i=j+1;
    }
    out[out.length-1]+=" return "+JSON.stringify(literal(expr));
  }
  need(!todo.size,"missing style case");
  return ["export class Style extends impl.Style {","    as_slice(): str {","        switch (this.tag) {",
    ...out,"        }","    }","}","impl.bind((t,c) => new Style(t,c))"].join("\n");
}

export function labelApi(path:string,style:Tags,opts:Tags,labels:Row,fill:Tags){
  const builders=labels.map(k=>'export function '+k+'(s: string) { return new Text("'+k+'", s); }');
  const units=style.tags.map((k,i)=>k===style.data?
    '        static '+k+'(value: FillColor) { return ctor('+i+', value); }':
    '        static get '+k+'() { return unit('+i+'); }');
  const flags=opts.tags.map(k=>k===opts.data?
    '        '+k+'(value: string) { return new Flag("'+k+'", value); },':
    '        '+k+': "'+k+'",');
  return `import { text_io } from "@rc2ts/collections";
import type { LabelText, Style as Value, Styles, FillColor } from ${JSON.stringify(path)};
export type Cow<L,T> = text_io.Cow<L,T>;
export type str = string;
export type char = string;
export type Option<T> = T | null;
export const None = null;
export type Result<T,E> = text_io.Result<T,E>;
export type Write = text_io.Write;
export const { Ok, Err, Vec, write, writeln, escape_default, format } = text_io;
export import io = text_io.io;

type Labels = LabelText<unknown>;
type Methods = { to_dot_string(self: Labels): string };
let labels: Methods;
type Factory = (tag: Styles, color?: FillColor) => Value;
let ctor: Factory;
class Text {
    constructor(readonly tag: Labels["tag"], readonly s: string) {}
    to_dot_string() { return labels.to_dot_string(this); }
}
${builders.join("\n")}
const styles = new Map<Styles,Value>();
function unit(tag: Styles) {
    let v = styles.get(tag);
    if (!v) styles.set(tag, v = ctor(tag));
    return v;
}
class Flag<T extends string, V> {
    constructor(readonly tag: T, readonly value: V) {}
}
export namespace impl {
    export const chars = text_io.chars;
    export type Label<T> = { readonly tag: keyof T; readonly s: T[keyof T]; to_dot_string(): string };
    export function LabelText<T extends Methods>(x: T) {
        if (labels) throw Error("duplicate enum implementation");
        labels = x;
        return Object.assign(x, { ${labels.join(", ")} });
    }
    export type Enum<K extends string,T> = K | {
        [P in keyof T]: { readonly tag: P; readonly value: T[P] }
    }[keyof T];
    export function bind(value: Factory) {
        if (ctor !== undefined) throw Error("duplicate enum constructor");
        ctor = value;
    }
    export class Style {
        constructor(readonly tag: Styles, private data?: FillColor) {
            if (!Number.isInteger(tag) || tag < 0 || tag >= ${style.tags.length} ||
                (tag === ${style.tags.indexOf(style.data)}) !== (data !== undefined) ||
                data !== undefined && (!Number.isInteger(data) || data < 0 || data >= ${fill.tags.length})) throw RangeError("style tag");
        }
        get value() {
            if (this.data === undefined) throw TypeError("missing variant field");
            return this.data;
        }
${units.join("\n")}
    }
    export const RenderOption = {
${flags.join("\n")}
    } as const;
}
`;
}
