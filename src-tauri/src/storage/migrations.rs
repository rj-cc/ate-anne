use crate::error::AppResult;
use rusqlite::Connection;
use rusqlite_migration::{Migrations, M};

pub fn migrations() -> Migrations<'static> {
    Migrations::new(vec![
        M::up(include_str!("../../migrations/0001_init.sql")),
        M::up(include_str!("../../migrations/0002_v1_1.sql")).foreign_key_check(),
        M::up(include_str!("../../migrations/0003_v1_2.sql")).foreign_key_check(),
        M::up(include_str!("../../migrations/0004_v1_3.sql")).foreign_key_check(),
    ])
}

pub fn run_migrations(conn: &mut Connection) -> AppResult<()> {
    migrations().to_latest(conn)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_are_valid() {
        migrations().validate().expect("migrations must validate");
    }
}
