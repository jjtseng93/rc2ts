// Repeated enum methods share one body across modules. Bind constant
// and tabular results once at initialization so AOT can follow calls to
// methods on more than one concrete payload in the same program.
import {stringToken} from "./record-code";
import type {Dispatch} from "./record-delegates";
import type {Capture} from "./record-repetitions";

export function classRule(id:string,n:Capture,g:Capture,outer:Dispatch){
  const method=(f:"chars"|"pairs"|"info"|"default"|"suggest")=>outer.methods.get(f)!.id;
  const inherited=[method("chars"),method("pairs"),method("info"),method("default")];
  return `interface Methods extends Pick<Kind, ${inherited.map(k=>JSON.stringify(k)).join(" | ")}> {
    ${method("suggest")}(a: ${n.Arch}, t: ${n.Value}): Option<Unit>;
}

type Make = { [K in keyof Methods]: (key: str) => Methods[K] };
export type { Unit as Self };

export interface Unit extends Methods {
    ${g.name}(): rustc_span.Symbol;
    variant: Kind;
}

export function ${id}($arch: keyof typeof ${n.OuterClass}, tag: str, $classes: str[], methods: Make) {
    const values = new Map<str, Unit>();
    for (const $class of [...$classes]) values.set($class, new Kind(tag, $class, methods).v0!);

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
  const names=[n.a,n.r,n.f,n.t];
  if(new Set([...names,n.flag,"filter","r","Ok"]).size!==8||new Set([...names,n.map,"set","more","values"]).size!==8)
    throw SyntaxError("conflicting catalogue parameters");
  const args=names.join(", ");
  const params=`${n.a}: ${n.Arch},
        ${n.r}: ${n.Model},
        ${n.f}: rustc_data_structures.fx.FxIndexSet<Symbol>,
        ${n.t}: ${n.Target},`;
  return `export class Reg {
    readonly peers: Reg[] = [];
    ${visit}(cb: (r: Reg) => void) {
        for (const r of this.peers) cb(r);
    }
    constructor(readonly classes: Classes, readonly row: Row, readonly variant: Item, readonly ${write}: Emit) {}
    ${n.name}(): str { return this.row.names[0]; }
    ${n.category}(): Unit { return this.classes.values.get(this.row.$class)!; }

    ${n.validate}(
        ${params}
        ${n.flag}: bool,
    ): Result<void, str> {
        for (const filter of this.row.filters) {
            const r = filter(${args}, ${n.flag});
            if (!r.ok) return r;
        }
        return Ok(undefined);
    }
}

export function ${id}<M extends object = {}>(
    $arch_regclass: Classes, $regs: Record<str, [str | str[], str[], str[]?]>, $errors: [str[], str][] = [],
    methods?: { impl: str; prefix?: str; ${write}: Emit; custom?: Emit; ${visit}?: Map<str, str[]> },
    rules = new Map<str, Filter>(), impl?: M,
) {
    const values = new Map<str, Reg & M>(), names = new Map<str, Reg & M>();
    for (const [$reg, [$classes, labels, tests]] of Object.entries($regs)) {
        const [$class, ...extra] = typeof $classes === "string" ? [$classes] : [...$classes];
        const filters: Filter[] = [];
        for (const k of [...(tests ?? [])]) filters.push(rules.get(k)!);
        const row = { index: values.size, $reg, $class, extra, names: [...labels], filters, prefix: methods?.prefix, custom: methods?.custom };
        const value = Object.assign(new Item(methods!.impl, $arch_regclass, row, methods!.${write}).v0, impl);
        values.set($reg, value);
        for (const name of row.names) names.set(name, value);
    }
    const peers = methods?.${visit};
    for (const r of values.values()) {
        for (const key of [...(peers?.get(r.row.$reg) ?? [r.row.$reg])]) r.peers.push(values.get(key)!);
    }
    function ${n.parse}(name: str): Result<Reg & M, $static<str>> {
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
}

type Filter = Reg["${n.validate}"];

export function filter<F extends Filter>(
    test: ((f: FxIndexSet<Symbol>) => bool) | str | ${n.Arch}, yes: ReturnType<F>, no: ReturnType<F>, flag?: bool,
): Filter {
    Object.freeze(yes);
    Object.freeze(no);
    return (a, m, f, t, c) => (typeof test === "string" ? f.has(test) : typeof test === "number" ? a === test : test(f)) &&
        (flag == null || c === flag) ? yes : no;
}

type Classes = ReturnType<typeof ${buckets}>;
type Row = { index: number; $reg: str; $class: str; extra: str[]; names: str[]; filters: Filter[]; prefix?: str; custom?: Emit };
type Emit = typeof write_name;

export function write_name(this: Reg, out: fmt.Write, a: ${n.Arch}, m: Option<char>): fmt.Result {
    if (this.row.custom) return this.row.custom.call(this, out, a, m);
    if (this.row.prefix) {
        const r = out.write_str(this.row.prefix);
        if (!r.ok) return r;
    }
    return out.write_str(this.${n.name}());
}`;
}

export function sliceRule(id:string,value:string,arch:string,outer:Dispatch){
  const method=outer.methods.get("pairs")!.id;
  return `export function cases<F extends Methods["${method}"] | Methods["${outer.methods.get("chars")!.id}"], T extends ReturnType<F> = ReturnType<F>>(
    data: Record<str, T>,
    tests: [str, ${arch} | bool, T][] = [],
    message?: str,
) {
    const tables = new Map(Object.entries(data));
    return function(id: str) {
        const base = tables.get(id) ?? tables.get("_");
        const rows = [...(base ?? [])];
        const lookup = new Map<${arch} | bool, T>();
        for (const [key, k, v] of tests) if (key === id) lookup.set(k, [...v] as T);
        return (a: ${arch}, e = false) => {
            const hit = lookup.get(a) ?? lookup.get(e);
            if (!hit && !base) unreachable(message);
            return (hit ?? rows) as T;
        };
    };
}

export function ${id}($rows: Record<str, ${value}[]>) {
    const result: [${value}, Option<Symbol>][] = [];
    for (const [$feature, $types] of Object.entries($rows)) {
        for (let i = 0; i < $types.length; i++) result.push([$types.at(i)!, $feature === "_" ? None : Some($feature)]);
    }
    return result;
}`;
}

// Separate the two constructors so that a callback returning an Item and
// a class conversion returning a Kind stay distinct under native AOT.
export function conversionRules(outer:Dispatch){
  const units=[...outer.routes.values()].filter(r=>!r.binding);
  if(units.length!==1)throw SyntaxError("expected a single unit alternative");
  return `function from(tag: Tag, r: Unit) {
    return tag(r) ? r.variant : unreachable();
}

function map(r: Option<Unit>, tag: Tag) {
    return r ? from(tag, r) : None;
}

type Tag = (r: Reg | Unit | null) => bool;
function tag(type: str): Tag {
    return r => (r?.variant.tag ?? ${JSON.stringify(units[0].key)}) === type;
}

function item(test: Tag, r: Reg) {
    return test(r) ? r.variant : unreachable();
}`;
}
