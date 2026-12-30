import {$resultType} from "./std-file";

const $ParsedFloat=$resultType();
export function $parseF64(text:string){
    // Number also accepts whitespace, empty strings and base-prefixed
    // integers. Rust instead accepts signed, case-insensitive inf and NaN.
    if(/^[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|inf(?:inity)?|nan)$/i.test(text)){
        const x=/^[+-]?inf/i.test(text)?(text[0]==="-"?-Infinity:Infinity):Number(text);
        return new $ParsedFloat<number,string>(x,null);
    }
    return text.length
        ?new $ParsedFloat<number,string>(undefined,"invalid float literal","ParseFloatError { kind: Invalid }")
        :new $ParsedFloat<number,string>(undefined,"cannot parse float from empty string","ParseFloatError { kind: Empty }");
}
