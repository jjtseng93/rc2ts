// Repeated enum methods share one body across modules. Bind constant
// and tabular results once at initialization so AOT can follow calls to
// methods on more than one concrete payload in the same program.
import {stringToken} from "./record-code";
import type {Dispatch} from "./record-delegates";
import type {Capture} from "./record-repetitions";

export function classRule(id:string,n:Capture,g:Capture,outer:Dispatch){
  const method=(f:"chars"|"pairs"|"info"|"default"|"suggest")=>outer.methods.get(f)!.id;
  return `interface Methods {
    ${method("chars")}(a: ${n.Arch}, e?: bool): $static<[char]>;
    ${method("pairs")}(a: ${n.Arch}, e?: bool): $static<[[${n.Value}, Option<Symbol>]]>;
    ${method("info")}(a: ${n.Arch}, t: ${n.Value}): Option<${n.Info}>;
    ${method("default")}(a: ${n.Arch}): Option<${n.Info}>;
    ${method("suggest")}(a: ${n.Arch}, t: ${n.Value}): Option<Unit>;
}

type Make = { [K in keyof Methods]: (key: str) => Methods[K] };
export type { Unit as Self };

export interface Unit extends Methods {
    ${g.name}(): rustc_span.Symbol;
    variant: ClassValue;
}

export function ${id}($arch: keyof typeof ${n.OuterClass}, tag: str, $classes: str[], methods: Make) {
    const values = new Map<str, Unit>();
    for (const $class of $classes) values.set($class, new ClassValue(tag, $class, methods).v0!);

    function ${g.parse}(name: rustc_span.Symbol): Result<Unit, $static<[rustc_span.Symbol]>> {
        const value = values.get(name);
        if (value) return Ok(value);
        return Err($classes);
    }

    function ${g.create}(): rustc_data_structures.fx.FxHashMap<
        ${n.OuterClass}, rustc_data_structures.fx.FxIndexSet<${n.Outer}>> {
        const { FxHashMap, FxIndexSet } = rustc_data_structures.fx;
        const map = new FxHashMap<${n.OuterClass}, FxIndexSet<${n.Outer}>>();
        for (const $class of values.values()) {
            map.set($class.variant, new FxIndexSet());
        }
        return map;
    }
    return { $arch, values, ${g.parse}, ${g.create} };
}

export function fixed<F extends (...a: never[]) => unknown>(v: ReturnType<F>) {
    return () => () => v;
}`;
}

export function entryRule(id:string,buckets:string,n:Capture,outer:Dispatch){
  const write=outer.methods.get("write")!.id;
  const visit=outer.methods.get("visit")!.id;
  const units=[...outer.routes.values()].filter(r=>!r.binding);
  if(units.length!==1)throw SyntaxError("expected a single unit alternative");
  const args=[n.a,n.r,n.f,n.t].join(", ");
  const params=`${n.a}: ${n.Arch},
        ${n.r}: ${n.Model},
        ${n.f}: rustc_data_structures.fx.FxIndexSet<Symbol>,
        ${n.t}: ${n.Target},`;
  return `function from(tag: Tag, r: Unit) {
    if (!tag(r)) return unreachable();
    return r.variant;
}

function map(r: Option<Unit>, tag: Tag) {
    return r ? from(tag, r) : None;
}

type Tag = (r: Reg | Unit | null) => bool;
function tag(type: str): Tag {
    return r => (r ? r.variant.tag : ${JSON.stringify(units[0].key)}) === type;
}

function wrap(cb: (r: RegValue) => void, tag: Tag) {
    return (r: Reg) => {
        if (!tag(r)) return unreachable();
        cb(r.variant);
    };
}

class Reg {
    readonly peers: Reg[] = [];
    ${visit}(cb: (r: Reg) => void) {
        for (const r of this.peers) cb(r);
    }
    constructor(readonly classes: Classes, readonly row: Row, readonly variant: RegValue, readonly ${write}: Emit) {}
    ${n.name}(): str { return this.row.names[0]; }
    ${n.category}(): Unit { return this.classes.values.get(this.row.$class)!; }

    ${n.validate}(
        ${params}
        ${n.flag}: bool,
    ): Result<void, str> {
        if (this.row.filter) return this.row.filter(${args}, ${n.flag});
        return Ok(undefined);
    }
}

type Classes = ReturnType<typeof ${buckets}>;
type Row = { $reg: str; $class: str; extra: str[]; names: str[]; filter?: Reg["${n.validate}"]; prefix?: str };
type Data = [str[] | str, str[]];

export function write_name(this: Reg, out: fmt.Write) {
    if (this.row.prefix) {
        const result = out.write_str(this.row.prefix);
        if (!result.ok) return result;
    }
    return out.write_str(this.${n.name}());
}

type Emit = (out: fmt.Write, a: ${n.Arch}, m: Option<char>) => fmt.Result;

export function ${id}(
    $arch_regclass: Classes, $regs: Record<str, Data>, $errors: [str[], str][] = [],
    methods?: { impl: str; prefix?: str; ${write}: Emit; ${visit}?: Map<str, str[]> },
    filters = new Map<str, Reg["${n.validate}"]>(),
) {
    const values = new Map<str, Reg>(), names = new Map<str, Reg>();
    for (const [$reg, [$classes, labels]] of Object.entries($regs)) {
        const keys = typeof $classes === "string" ? [$classes] : Array.from($classes);
        const $class = keys[0], extra = keys.slice(1);
        const row = { $reg, $class, extra, names: Array.from(labels), filter: filters.get($reg), prefix: methods?.prefix };
        const value = new RegValue(methods!.impl, $arch_regclass, row, methods!.${write}).v0;
        values.set(row.$reg, value);
        for (const name of row.names) names.set(name, value);
    }
    const peers = methods?.${visit} ?? new Map<str, str[]>();
    for (const r of values.values()) {
        const links = peers.get(r.row.$reg);
        if (links) {
            const keys = [...links];
            for (const key of keys) r.peers.push(values.get(key)!);
        } else r.peers.push(r);
    }
    function ${n.parse}(name: str): Result<Reg, $static<str>> {
        const $reg = names.get(name);
        if ($reg) return new OkValue($reg);
        for (const [$bad_reg, $error] of $errors) if ($bad_reg.includes(name)) return Err($error);
        return Err(${JSON.stringify(stringToken(n.unknown))});
    }

    function ${n.fill}(
        ${params}
        ${n.map}: rustc_data_structures.fx.FxHashMap<${n.OuterClass}, rustc_data_structures.fx.FxIndexSet<${n.Outer}>>,
    ) {
        for (const $reg of values.values()) {
            if ($reg.${n.validate}(${args}, false).ok) {
                const set = ${n.map}.get($reg.${n.category}().variant);
                if (set) set.add($reg.variant);
                for (const $extra_class of $reg.row.extra) {
                    const more = ${n.map}.get($arch_regclass.values.get($extra_class)!.variant);
                    if (more) more.add($reg.variant);
                }
            }
        }
    }
    return { values, ${n.parse}, ${n.fill} };
}`;
}

export function sliceRule(id:string,value:string,arch:string,outer:Dispatch){
  const method=outer.methods.get("pairs")!.id;
  return `type Table = Record<str, ${value}[]>;

export function cases<F extends Methods["${method}"] | Methods["${outer.methods.get("chars")!.id}"]>(
    data: Record<str, ReturnType<F>>,
    tests: [str, ${arch} | bool, ReturnType<F>][] = [],
    message?: str,
) {
    const tables = new Map(Object.entries(data));
    return function(id: str) {
        const base = tables.get(id) ?? tables.get("_");
        const rows = [...(base ?? [])];
        const lookup = new Map<${arch} | bool, ReturnType<F>>();
        for (const [key, k, v] of tests) if (key === id) lookup.set(k, [...v] as ReturnType<F>);
        return (a: ${arch}, e = false) => {
            const hit = lookup.get(a) ?? lookup.get(e);
            if (!hit && !base) unreachable(message);
            return (hit ?? rows) as ReturnType<F>;
        };
    };
}

export function ${id}($rows: Table) {
    const result: [${value}, Option<Symbol>][] = [];
    for (const [$feature, $types] of Object.entries($rows)) {
        for (let i = 0; i < $types.length; i++) result.push([$types.at(i)!, $feature === "_" ? None : Some($feature)]);
    }
    return result;
}`;
}
