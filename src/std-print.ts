function println(format:string, ...args:(string|number|boolean)[]){
    const pieces=format.split("{}");
    let line=pieces[0];
    for(let i=0;i<args.length;i++)line+=String(args[i])+pieces[i+1];
    console.log(line);
}
export {};
