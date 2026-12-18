macro_rules! forward {
    () => { emit!() };
    ($($arg:tt)*) => {{ emit!($($arg)*); }};
}
