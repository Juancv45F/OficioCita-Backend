-- Datos de ejemplo (idempotente). Aplicar después de schema.sql:
--   supabase db query --remote=<project-ref> -f supabase/seed.sql
-- Los usuarios seed_* no tienen cuenta en Clerk: solo sirven para poblar el catálogo.

INSERT INTO "User" ("id", "clerkId", "firstName", "lastName", "role") VALUES
  ('seed_u_prov1', 'seed_prov1', 'Luis', 'Hernández', 'prestador'),
  ('seed_u_prov2', 'seed_prov2', 'María', 'López', 'prestador'),
  ('seed_u_prov3', 'seed_prov3', 'Jorge', 'Martínez', 'prestador'),
  ('seed_u_prov4', 'seed_prov4', 'Ana', 'García', 'prestador'),
  ('seed_u_prov5', 'seed_prov5', 'Ricardo', 'Torres', 'prestador'),
  ('seed_u_cli1', 'seed_cli1', 'Carla', 'Ramírez', 'cliente'),
  ('seed_u_cli2', 'seed_cli2', 'Pedro', 'Sánchez', 'cliente')
ON CONFLICT ("clerkId") DO NOTHING;

INSERT INTO "ProviderProfile" ("id", "userId", "trades", "yearsExperience", "bio", "coverage", "rates", "availability", "status", "verifiedAt") VALUES
  ('seed_p1', 'seed_u_prov1', ARRAY['Plomería'], 12, 'Fugas, instalación de calentadores y tinacos.',
   '{"city":"Centro","radiusKm":8}', '{"type":"visita","amount":350}',
   '{"lunes":[{"from":"09:00","to":"18:00"}],"martes":[{"from":"09:00","to":"18:00"}],"miercoles":[{"from":"09:00","to":"18:00"}],"jueves":[{"from":"09:00","to":"18:00"}],"viernes":[{"from":"09:00","to":"18:00"}]}',
   'verificado', now()),
  ('seed_p2', 'seed_u_prov2', ARRAY['Electricidad'], 8, 'Instalaciones eléctricas residenciales y cortocircuitos.',
   '{"city":"Jardines de la Asunción","radiusKm":10}', '{"type":"hora","amount":250}',
   '{"lunes":[{"from":"08:00","to":"16:00"}],"miercoles":[{"from":"08:00","to":"16:00"}],"viernes":[{"from":"08:00","to":"16:00"}],"sabado":[{"from":"09:00","to":"13:00"}]}',
   'verificado', now()),
  ('seed_p3', 'seed_u_prov3', ARRAY['Carpintería'], 15, 'Muebles a medida, puertas y closets.',
   '{"city":"Pirámides","radiusKm":12}', '{"type":"cotizacion"}',
   '{"martes":[{"from":"10:00","to":"19:00"}],"jueves":[{"from":"10:00","to":"19:00"}],"sabado":[{"from":"10:00","to":"14:00"}]}',
   'verificado', now()),
  ('seed_p4', 'seed_u_prov4', ARRAY['Pintura', 'Impermeabilización'], 6, 'Pintura interior y exterior, impermeabilización de azoteas.',
   '{"city":"Ojocaliente","radiusKm":15}', '{"type":"visita","amount":300}',
   '{"lunes":[{"from":"09:00","to":"17:00"}],"martes":[{"from":"09:00","to":"17:00"}],"miercoles":[{"from":"09:00","to":"17:00"}],"jueves":[{"from":"09:00","to":"17:00"}],"viernes":[{"from":"09:00","to":"17:00"}],"sabado":[{"from":"09:00","to":"14:00"}]}',
   'verificado', now()),
  ('seed_p5', 'seed_u_prov5', ARRAY['Cerrajería'], 10, 'Apertura de puertas, cambio de chapas y duplicado de llaves.',
   '{"city":"Centro","radiusKm":20}', '{"type":"visita","amount":200}',
   '{"lunes":[{"from":"08:00","to":"20:00"}],"martes":[{"from":"08:00","to":"20:00"}],"miercoles":[{"from":"08:00","to":"20:00"}],"jueves":[{"from":"08:00","to":"20:00"}],"viernes":[{"from":"08:00","to":"20:00"}],"sabado":[{"from":"08:00","to":"20:00"}],"domingo":[{"from":"10:00","to":"14:00"}]}',
   'verificado', now())
ON CONFLICT ("userId") DO NOTHING;

INSERT INTO "citas" ("id", "clientId", "providerId", "service", "description", "address", "scheduledAt", "status", "updatedAt") VALUES
  ('seed_c1', 'seed_u_cli1', 'seed_p1', 'Plomería', 'Fuga en el lavabo del baño principal.', 'Calle Madero 120, Centro', now() - interval '20 days', 'completada', now()),
  ('seed_c2', 'seed_u_cli2', 'seed_p1', 'Plomería', 'Instalación de calentador de paso.', 'Av. López Mateos 301, Centro', now() - interval '12 days', 'completada', now()),
  ('seed_c3', 'seed_u_cli1', 'seed_p2', 'Electricidad', 'Se bota la pastilla al encender el microondas.', 'Av. Las Américas 45', now() - interval '8 days', 'completada', now()),
  ('seed_c4', 'seed_u_cli2', 'seed_p4', 'Pintura', 'Pintar fachada de casa de dos pisos.', 'Calle Ojocaliente 88', now() - interval '5 days', 'completada', now())
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "resenas" ("id", "appointmentId", "providerId", "authorId", "rating", "comment") VALUES
  ('seed_r1', 'seed_c1', 'seed_p1', 'seed_u_cli1', 5, 'Llegó puntual y resolvió la fuga en menos de una hora.'),
  ('seed_r2', 'seed_c2', 'seed_p1', 'seed_u_cli2', 4, 'Buen trabajo, dejó todo limpio.'),
  ('seed_r3', 'seed_c3', 'seed_p2', 'seed_u_cli1', 5, 'Encontró el problema rápido y explicó todo.'),
  ('seed_r4', 'seed_c4', 'seed_p4', 'seed_u_cli2', 4, 'Quedó muy bien la fachada.')
ON CONFLICT ("appointmentId") DO NOTHING;

UPDATE "ProviderProfile" p SET
  "ratingAverage" = s.avg, "reviewCount" = s.n
FROM (SELECT "providerId", avg("rating")::float AS avg, count(*)::int AS n FROM "resenas" GROUP BY 1) s
WHERE p."id" = s."providerId";
