// Formatting support for scalar {} slots. Scan the format only once so
// braces and percent signs in arguments are always literal.
function println(format:string, ...args:(string|number|boolean)[]){
    let line="", slot=0, start=0;
    for(let i=0;i<format.length;i++){
        if(format[i]!=="{" && format[i]!=="}")continue;
        line+=format.slice(start,i);
        if(format[i]==="{" && format[i+1]==="}")line+=String(args[slot++]);
        else line+=format[i];
        start=++i+1;
    }
    console.log(line+format.slice(start));
}
export {};
