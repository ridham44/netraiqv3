import sqlite3, sys
c = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
print("db objects:", c.execute("select type, name from sqlite_master where name in ('departments','dept_doors','persons','sightings') order by name").fetchall())
print("persons:", c.execute("select count(*) from persons").fetchone()[0],
      " sightings:", c.execute("select count(*) from sightings").fetchone()[0],
      " sightings with person_id:", c.execute("select count(*) from sightings where person_id is not null").fetchone()[0],
      " dept_doors:", c.execute("select count(*) from dept_doors").fetchone()[0])
print("dept_doors rows:", c.execute("select d.camera_id, p.name, d.door, d.from_at, d.to_at from dept_doors d left join departments p on p.id = d.dept_id").fetchall())
