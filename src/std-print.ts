// Scalar {} and numeric array {:?} slots. Scan the format only once so
// braces and percent signs in arguments are always literal.
export type $PrintArg=string|number|boolean|readonly number[];
export function $format(format:string, args:$PrintArg[]){
    let line="", slot=0, start=0;
    for(let i=0;i<format.length;i++){
        if(format[i]!=="{" && format[i]!=="}")continue;
        line+=format.slice(start,i);
        if(format[i]==="{" && format[i+1]==="}")line+=String(args[slot++]);
        else if(format.startsWith("{:?}",i)){
            const list=args[slot++];
            if(!Array.isArray(list))throw TypeError("expected a numeric array");
            line+="["+list.join(", ")+"]";
            i+=2;
        }
        else line+=format[i];
        start=++i+1;
    }
    return line+format.slice(start);
}
function println(format:string, ...args:$PrintArg[]){
    console.log($format(format,args));
}
function eprintln(format:string, ...args:$PrintArg[]){
    console.error($format(format,args));
}
