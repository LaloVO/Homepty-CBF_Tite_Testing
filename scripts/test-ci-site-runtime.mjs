// HPY-195, FIX-195-C (REV-195-CONSUMIDORES F7): las pruebas del runtime de los sitios corren en cada push y pull request.
//
// Por qué importa (owner, entradas 111 y 118): las reglas de la captación y del lead de los sitios (el aviso y su hora, la procedencia del
// token, los topes, los tipos de cada bucket, la llave de cada sitio) sólo las vigilaba quien corría `pnpm test:site-runtime` a mano. Si
// alguien quita el flujo, su disparo en push o en pull request, la instalación o el paso de las pruebas, esto falla (y corre en el mismo
// flujo que cuida). Sin dependencias: lee el YAML como texto, con la forma exacta que tiene.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const RUTA = new URL("../.github/workflows/test-site-runtime.yml", import.meta.url);
const SCRIPTS = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts;

describe("el flujo de las pruebas del runtime de los sitios (F7)", () => {
  it("existe y se dispara en cada push y en cada pull request", () => {
    assert.ok(existsSync(RUTA), ".github/workflows/test-site-runtime.yml");
    const flujo = readFileSync(RUTA, "utf8");
    const disparo = /\non:\n((?:  .*\n)+)/.exec(flujo)?.[1] ?? "";
    assert.match(disparo, /^  push:\s*$/m);
    assert.match(disparo, /^  pull_request:\s*$/m);
    assert.doesNotMatch(disparo, /branches|paths/, "sin filtros: cada push y cada pull request");
  });

  it("instala con el lockfile y después corre pnpm test:site-runtime, que es la lista completa de pruebas", () => {
    const flujo = readFileSync(RUTA, "utf8");
    const instalar = flujo.indexOf("run: pnpm install --frozen-lockfile");
    const probar = flujo.indexOf("run: pnpm test:site-runtime");
    assert.ok(instalar > 0 && probar > instalar, "las pruebas corren después de instalar");
    assert.match(SCRIPTS["test:site-runtime"], /scripts\/test-seller-inquiry-route\.mjs/);
    assert.match(SCRIPTS["test:site-runtime"], /scripts\/test-ci-site-runtime\.mjs/, "esta prueba está en la lista que corre el flujo");
  });

  it("las acciones van fijadas por el SHA de su commit y el checkout no guarda el token", () => {
    const flujo = readFileSync(RUTA, "utf8");
    const usos = [...flujo.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
    assert.ok(usos.length >= 3);
    for (const uso of usos) assert.match(uso, /@[0-9a-f]{40}$/, uso);
    assert.match(flujo, /persist-credentials: false/);
  });
});
