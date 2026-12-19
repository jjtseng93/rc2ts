fn main() {
    let mut n = 5;
    let r = &mut n;
    *r = *r + 4;
    let p = &raw mut n;
    unsafe { *p = *p * 2; }
    println!("{}", n);
}
