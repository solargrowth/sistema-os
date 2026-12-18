import { NextRequest, NextResponse } from "next/server";

interface Coordenadas {
  lat: number;
  lon: number;
  displayName?: string;
}

const calcularHaversineKm = (a: Coordenadas, b: Coordenadas): number => {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.sqrt(h));
};

const gerarCandidatosEndereco = (endereco: string): string[] => {
  const limpo = endereco.trim();
  const hifensNormalizados = limpo.replace(/\s+-\s+/g, ", ");
  const semCep = hifensNormalizados
    .replace(/\b\d{5}-?\d{3}\b/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/,\s*,/g, ",")
    .trim();
  const semComplemento = semCep
    .replace(/\b(apt|apto|apartamento|bloco|bl|sala|sl|casa|fundos|loja)\b[^,]*/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/,\s*,/g, ",")
    .trim();

  const brutos = [hifensNormalizados, semCep, semComplemento, limpo]
    .filter(Boolean)
    .map((e) => (/brasil|brazil/i.test(e) ? e : `${e}, Brasil`));

  return Array.from(new Set(brutos));
};

const geocodificarPhoton = async (query: string): Promise<Coordenadas | null> => {
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=1`;
    const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: { name?: string; city?: string; state?: string };
      }>;
    };

    const first = data.features?.[0];
    const coords = first?.geometry?.coordinates;
    if (!coords || coords.length < 2) return null;

    const [lon, lat] = coords;
    if (typeof lat !== "number" || typeof lon !== "number") return null;

    const label = [
      first?.properties?.name,
      first?.properties?.city,
      first?.properties?.state,
    ]
      .filter(Boolean)
      .join(", ");

    return { lat, lon, displayName: label || query };
  } catch {
    return null;
  }
};

const geocodificarEndereco = async (endereco: string): Promise<Coordenadas | null> => {
  const candidatos = gerarCandidatosEndereco(endereco);

  for (const query of candidatos) {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=br&q=${encodeURIComponent(
        query
      )}`;

      const res = await fetch(url, {
        headers: {
          "User-Agent": "SistemaOS-ControleVistorias/1.0",
          "Accept-Language": "pt-BR,pt;q=0.9",
        },
        signal: AbortSignal.timeout(7000),
      });

      if (res.ok) {
        const data = (await res.json()) as Array<{
          lat: string;
          lon: string;
          display_name?: string;
        }>;
        if (Array.isArray(data) && data.length > 0) {
          const lat = parseFloat(data[0].lat);
          const lon = parseFloat(data[0].lon);
          if (!isNaN(lat) && !isNaN(lon)) {
            return { lat, lon, displayName: data[0].display_name };
          }
        }
      }
    } catch {
      // Continua para o próximo candidato ou provedor fallback
    }
  }

  // Fallback com Photon (OpenStreetMap) caso Nominatim não encontre ou limite a taxa
  for (const query of candidatos) {
    const photonRes = await geocodificarPhoton(query);
    if (photonRes) return photonRes;
  }

  return null;
};

const calcularRotaGoogleMaps = async (
  origem: string,
  destino: string,
  apiKey: string
): Promise<{ km: number; metodo: string } | null> => {
  try {
    const url = `https://maps.googleapis.com/maps/api/directions/json?origin=${encodeURIComponent(
      origem
    )}&destination=${encodeURIComponent(
      destino
    )}&mode=driving&alternatives=true&region=br&units=metric&key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      status?: string;
      routes?: Array<{ legs?: Array<{ distance?: { value?: number } }> }>;
    };

    if (data.status !== "OK" || !data.routes?.length) return null;

    const distanciasMetros = data.routes
      .map((route) =>
        (route.legs || []).reduce((acc, leg) => acc + (leg.distance?.value || 0), 0)
      )
      .filter((m) => m > 0);

    if (!distanciasMetros.length) return null;

    const menorMetros = Math.min(...distanciasMetros);
    return {
      km: Math.round((menorMetros / 1000) * 10) / 10,
      metodo: "google_rota_mais_curta",
    };
  } catch {
    return null;
  }
};

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { origem?: string; destino?: string };
    const origem = (body.origem || "").trim();
    const destino = (body.destino || "").trim();

    if (!origem || !destino) {
      return NextResponse.json(
        { error: "Informe o endereço do vistoriador e o endereço do cliente." },
        { status: 400 }
      );
    }

    if (origem.toLowerCase() === destino.toLowerCase()) {
      return NextResponse.json({
        km: 0,
        kmFormatado: "0.0",
        metodo: "mesmo_endereco",
      });
    }

    const googleKey = process.env.GOOGLE_MAPS_API_KEY;
    if (googleKey) {
      const googleRes = await calcularRotaGoogleMaps(origem, destino, googleKey);
      if (googleRes) {
        return NextResponse.json({
          km: googleRes.km,
          kmFormatado: googleRes.km.toFixed(1),
          metodo: googleRes.metodo,
        });
      }
    }

    const coordOrigem = await geocodificarEndereco(origem);
    const coordDestino = await geocodificarEndereco(destino);

    if (!coordOrigem || !coordDestino) {
      return NextResponse.json(
        {
          error: !coordOrigem
            ? "Não foi possível localizar o endereço do vistoriador no mapa. Informe rua, cidade e estado ou preencha o KM manualmente."
            : "Não foi possível localizar o endereço do cliente no mapa. Informe rua, cidade e estado ou preencha o KM manualmente.",
        },
        { status: 422 }
      );
    }

    try {
      const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${coordOrigem.lon},${coordOrigem.lat};${coordDestino.lon},${coordDestino.lat}?overview=false&alternatives=true`;
      const osrmRes = await fetch(osrmUrl, { signal: AbortSignal.timeout(8000) });

      if (osrmRes.ok) {
        const osrmData = (await osrmRes.json()) as {
          code?: string;
          routes?: Array<{ distance?: number }>;
        };

        const distancias = (osrmData.routes || [])
          .map((r) => r.distance || 0)
          .filter((d) => d > 0);

        if (osrmData.code === "Ok" && distancias.length > 0) {
          const menorMetros = Math.min(...distancias);
          const km = Math.round((menorMetros / 1000) * 10) / 10;
          return NextResponse.json({
            km,
            kmFormatado: km.toFixed(1),
            metodo: "rota_mais_curta",
            origemResolvida: coordOrigem.displayName,
            destinoResolvido: coordDestino.displayName,
          });
        }
      }
    } catch {
      // Fallback para distância em linha reta caso o serviço de rotas esteja indisponível
    }

    const haversineKm = Math.round(calcularHaversineKm(coordOrigem, coordDestino) * 10) / 10;
    return NextResponse.json({
      km: haversineKm,
      kmFormatado: haversineKm.toFixed(1),
      metodo: "estimativa_reta",
      origemResolvida: coordOrigem.displayName,
      destinoResolvido: coordDestino.displayName,
    });
  } catch (error) {
    console.error("Erro ao calcular distância:", error);
    return NextResponse.json(
      { error: "Erro ao calcular a distância automática. Você pode informar o KM manualmente." },
      { status: 500 }
    );
  }
}
