import { NextRequest, NextResponse } from "next/server";

interface Coordenadas {
  lat: number;
  lon: number;
  displayName?: string;
}

interface DadosCep {
  cep: string;
  street?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
}

interface EnderecoAnalisado {
  original: string;
  expandido: string;
  cep?: string;
  rua?: string;
  numero?: string;
  bairro?: string;
  cidade?: string;
  estado?: string;
}

interface NominatimItem {
  lat: string;
  lon: string;
  display_name?: string;
  address?: {
    road?: string;
    city?: string;
    town?: string;
    municipality?: string;
    village?: string;
    city_district?: string;
    suburb?: string;
    state?: string;
    postcode?: string;
    "ISO3166-2-lvl4"?: string;
  };
}

const UFS_BRASIL: Record<string, string> = {
  AC: "Acre",
  AL: "Alagoas",
  AP: "Amapá",
  AM: "Amazonas",
  BA: "Bahia",
  CE: "Ceará",
  DF: "Distrito Federal",
  ES: "Espírito Santo",
  GO: "Goiás",
  MA: "Maranhão",
  MT: "Mato Grosso",
  MS: "Mato Grosso do Sul",
  MG: "Minas Gerais",
  PA: "Pará",
  PB: "Paraíba",
  PR: "Paraná",
  PE: "Pernambuco",
  PI: "Piauí",
  RJ: "Rio de Janeiro",
  RN: "Rio Grande do Norte",
  RS: "Rio Grande do Sul",
  RO: "Rondônia",
  RR: "Roraima",
  SC: "Santa Catarina",
  SP: "São Paulo",
  SE: "Sergipe",
  TO: "Tocantins",
};

const normalizarTexto = (texto?: string): string => {
  if (!texto) return "";
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
};

const expandirAbreviacoesBR = (endereco: string): string => {
  return endereco
    .trim()
    .replace(/(^|[,\-\s])r\.\s+/gi, "$1Rua ")
    .replace(/(^|[,\-\s])av\.\s+/gi, "$1Avenida ")
    .replace(/(^|[,\-\s])al\.\s+/gi, "$1Alameda ")
    .replace(/(^|[,\-\s])trav\.\s+/gi, "$1Travessa ")
    .replace(/(^|[,\-\s])tv\.\s+/gi, "$1Travessa ")
    .replace(/(^|[,\-\s])p[çc]a?\.\s+/gi, "$1Praça ")
    .replace(/(^|[,\-\s])rod\.\s+/gi, "$1Rodovia ")
    .replace(/(^|[,\-\s])estr\.\s+/gi, "$1Estrada ")
    .replace(/\s{2,}/g, " ")
    .trim();
};

const extrairCep = (endereco: string): string | undefined => {
  const match = endereco.match(/\b(\d{5})-?(\d{3})\b/);
  if (!match) return undefined;
  return `${match[1]}${match[2]}`;
};

const formatarCep = (cep8: string): string => {
  return cep8.length === 8 ? `${cep8.slice(0, 5)}-${cep8.slice(5)}` : cep8;
};

const consultarCepBR = async (cep8: string): Promise<DadosCep | null> => {
  // 1. Tenta BrasilAPI v2
  try {
    const res = await fetch(`https://brasilapi.com.br/api/cep/v2/${cep8}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        cep?: string;
        street?: string;
        neighborhood?: string;
        city?: string;
        state?: string;
      };
      if (data.city || data.street) {
        return {
          cep: cep8,
          street: data.street || undefined,
          neighborhood: data.neighborhood || undefined,
          city: data.city || undefined,
          state: data.state || undefined,
        };
      }
    }
  } catch {
    // Fallback para ViaCEP
  }

  // 2. Fallback ViaCEP
  try {
    const res = await fetch(`https://viacep.com.br/ws/${cep8}/json/`, {
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        erro?: boolean;
        logradouro?: string;
        bairro?: string;
        localidade?: string;
        uf?: string;
      };
      if (!data.erro && (data.localidade || data.logradouro)) {
        return {
          cep: cep8,
          street: data.logradouro || undefined,
          neighborhood: data.bairro || undefined,
          city: data.localidade || undefined,
          state: data.uf || undefined,
        };
      }
    }
  } catch {
    // Ignora falha na consulta de CEP
  }

  return null;
};

const analisarEnderecoBR = async (
  enderecoOriginal: string
): Promise<EnderecoAnalisado> => {
  const expandido = expandirAbreviacoesBR(enderecoOriginal);
  const cep = extrairCep(expandido);
  const semCep = expandido
    .replace(/\b\d{5}-?\d{3}\b/g, "")
    .replace(/\bbrasil\b|\bbrazil\b/gi, "")
    .replace(/[,\s-]+$/g, "")
    .trim();

  let estado: string | undefined;
  let cidade: string | undefined;
  let rua: string | undefined;
  let numero: string | undefined;
  let bairro: string | undefined;

  // Tenta extrair UF (ex: "São Paulo - SP" ou "São Paulo, SP")
  const matchCidadeUf = semCep.match(
    /(?:^|[,\-])\s*([A-Za-zÀ-ÿ\s.]+?)\s*(?:-|\/|,)\s*([A-Z]{2})\b/i
  );
  if (matchCidadeUf) {
    const ufCand = matchCidadeUf[2].toUpperCase();
    if (UFS_BRASIL[ufCand]) {
      estado = ufCand;
      cidade = matchCidadeUf[1].trim();
    }
  }

  // Extrai número do logradouro (ex: "Rua X, 36 - ..." ou "Rua X, 162, ...")
  const partes = semCep
    .split(/\s*,\s*|\s+-\s+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (partes.length > 0) {
    const primeira = partes[0];
    const matchNumNaPrimeira = primeira.match(/^(.+?)\s+(\d{1,6}[A-Za-z]?)$/);
    if (matchNumNaPrimeira && !/^(cep|km)\b/i.test(matchNumNaPrimeira[1])) {
      rua = matchNumNaPrimeira[1].trim();
      numero = matchNumNaPrimeira[2].trim();
    } else {
      rua = primeira;
      if (partes.length > 1) {
        const matchNumSegunda = partes[1].match(/^n?[°º]?\s*(\d{1,6})\b/i);
        if (matchNumSegunda) {
          numero = matchNumSegunda[1];
        }
      }
    }
  }

  // Se houver CEP, enriquece com dados oficiais dos Correios (BrasilAPI / ViaCEP)
  if (cep) {
    const dadosCep = await consultarCepBR(cep);
    if (dadosCep) {
      if (dadosCep.street) rua = dadosCep.street;
      if (dadosCep.neighborhood) bairro = dadosCep.neighborhood;
      if (dadosCep.city) cidade = dadosCep.city;
      if (dadosCep.state) estado = dadosCep.state.toUpperCase();
    }
  }

  return {
    original: enderecoOriginal.trim(),
    expandido,
    cep,
    rua,
    numero,
    bairro,
    cidade,
    estado,
  };
};

const cidadeCompativel = (
  candidatoCidade: string | undefined,
  cidadeEsperada: string | undefined
): boolean => {
  if (!cidadeEsperada) return true;
  if (!candidatoCidade) return false;
  const a = normalizarTexto(candidatoCidade);
  const b = normalizarTexto(cidadeEsperada);
  return a === b || a.includes(b) || b.includes(a);
};

const estadoCompativel = (
  candidatoEstado: string | undefined,
  candidatoIso: string | undefined,
  ufEsperada: string | undefined
): boolean => {
  if (!ufEsperada) return true;
  const uf = ufEsperada.toUpperCase();
  if (candidatoIso && candidatoIso.toUpperCase() === `BR-${uf}`) {
    return true;
  }
  const nomeEstadoEsperado = UFS_BRASIL[uf];
  if (!candidatoEstado) return false;
  const normCand = normalizarTexto(candidatoEstado);
  return (
    normCand === normalizarTexto(uf) ||
    (Boolean(nomeEstadoEsperado) &&
      normCand === normalizarTexto(nomeEstadoEsperado))
  );
};

const selecionarMelhorNominatim = (
  itens: NominatimItem[],
  info: EnderecoAnalisado
): Coordenadas | null => {
  if (!Array.isArray(itens) || itens.length === 0) return null;

  const filtrados = itens.filter((item) => {
    const addr = item.address;
    const cidadeCand =
      addr?.city ||
      addr?.town ||
      addr?.municipality ||
      addr?.village ||
      addr?.city_district;

    const okCidade = cidadeCompativel(cidadeCand, info.cidade);
    const okEstado = estadoCompativel(
      addr?.state,
      addr?.["ISO3166-2-lvl4"],
      info.estado
    );

    return okCidade && okEstado;
  });

  if (filtrados.length === 0) {
    // Se temos cidade esperada, NÃO aceitamos resultado de outra cidade
    if (info.cidade) return null;
    const primeiro = itens[0];
    const lat = parseFloat(primeiro.lat);
    const lon = parseFloat(primeiro.lon);
    if (isNaN(lat) || isNaN(lon)) return null;
    return { lat, lon, displayName: primeiro.display_name };
  }

  // Prioriza quem casar CEP ou nome da rua ou bairro
  const cepEsperado5 = info.cep ? info.cep.slice(0, 5) : "";
  const bairroNorm = normalizarTexto(info.bairro);
  const ruaNorm = normalizarTexto(info.rua);

  const pontuar = (item: NominatimItem): number => {
    let score = 0;
    const postNorm = (item.address?.postcode || "").replace(/\D/g, "");
    const roadNorm = normalizarTexto(item.address?.road);
    const suburbNorm = normalizarTexto(item.address?.suburb);

    if (info.cep && postNorm === info.cep) score += 100;
    else if (cepEsperado5 && postNorm.startsWith(cepEsperado5)) score += 40;

    if (ruaNorm && roadNorm && (roadNorm === ruaNorm || roadNorm.includes(ruaNorm))) {
      score += 50;
    }
    if (bairroNorm && suburbNorm && suburbNorm.includes(bairroNorm)) {
      score += 20;
    }
    return score;
  };

  const ordenado = [...filtrados].sort((a, b) => pontuar(b) - pontuar(a));
  const melhor = ordenado[0];
  const lat = parseFloat(melhor.lat);
  const lon = parseFloat(melhor.lon);
  if (isNaN(lat) || isNaN(lon)) return null;
  return { lat, lon, displayName: melhor.display_name };
};

const buscarNominatim = async (
  params: URLSearchParams,
  info: EnderecoAnalisado
): Promise<Coordenadas | null> => {
  try {
    params.set("format", "jsonv2");
    params.set("addressdetails", "1");
    params.set("limit", "5");
    params.set("countrycodes", "br");

    const url = `https://nominatim.openstreetmap.org/search?${params.toString()}`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "SistemaOS-ControleVistorias/1.0",
        "Accept-Language": "pt-BR,pt;q=0.9",
      },
      signal: AbortSignal.timeout(7000),
    });

    if (!res.ok) return null;
    const data = (await res.json()) as NominatimItem[];
    return selecionarMelhorNominatim(data, info);
  } catch {
    return null;
  }
};

const geocodificarPhoton = async (
  query: string,
  info: EnderecoAnalisado
): Promise<Coordenadas | null> => {
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(
      query
    )}&limit=5`;
    const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: {
          name?: string;
          street?: string;
          city?: string;
          district?: string;
          state?: string;
          postcode?: string;
          countrycode?: string;
        };
      }>;
    };

    const features = (data.features || []).filter((f) => {
      const p = f.properties;
      if (p?.countrycode && p.countrycode.toUpperCase() !== "BR") return false;
      const okCidade = cidadeCompativel(p?.city, info.cidade);
      const okEstado = estadoCompativel(p?.state, undefined, info.estado);
      return okCidade && okEstado;
    });

    const escolhido = features[0];
    const coords = escolhido?.geometry?.coordinates;
    if (!coords || coords.length < 2) return null;

    const [lon, lat] = coords;
    if (typeof lat !== "number" || typeof lon !== "number") return null;

    const label = [
      escolhido.properties?.street || escolhido.properties?.name,
      escolhido.properties?.district,
      escolhido.properties?.city,
      escolhido.properties?.state,
    ]
      .filter(Boolean)
      .join(", ");

    return { lat, lon, displayName: label || query };
  } catch {
    return null;
  }
};

const geocodificarEndereco = async (
  endereco: string
): Promise<Coordenadas | null> => {
  const info = await analisarEnderecoBR(endereco);
  const nomeEstado = info.estado ? UFS_BRASIL[info.estado] || info.estado : undefined;

  // 1. Busca estruturada no Nominatim (evita confundir cidade "São Paulo" com estado "São Paulo")
  if (info.rua && info.cidade) {
    if (info.numero) {
      const pComNumero = new URLSearchParams({
        street: `${info.numero} ${info.rua}`,
        city: info.cidade,
      });
      if (nomeEstado) pComNumero.set("state", nomeEstado);
      const res = await buscarNominatim(pComNumero, info);
      if (res) return res;
    }

    const pSemNumero = new URLSearchParams({
      street: info.rua,
      city: info.cidade,
    });
    if (nomeEstado) pSemNumero.set("state", nomeEstado);
    const resRua = await buscarNominatim(pSemNumero, info);
    if (resRua) return resRua;
  }

  // 2. Busca por CEP estruturado no Nominatim
  if (info.cep) {
    const pCep = new URLSearchParams({
      postalcode: formatarCep(info.cep),
    });
    if (info.cidade) pCep.set("city", info.cidade);
    if (nomeEstado) pCep.set("state", nomeEstado);
    const resCep = await buscarNominatim(pCep, info);
    if (resCep) return resCep;
  }

  // 3. Busca textual limpa no Nominatim (com validação rígida de cidade/estado)
  const queriesTexto: string[] = [];
  if (info.rua && info.cidade) {
    const partes = [
      info.numero ? `${info.rua}, ${info.numero}` : info.rua,
      info.bairro,
      info.cidade,
      info.estado,
      "Brasil",
    ].filter(Boolean);
    queriesTexto.push(partes.join(", "));
  }
  const normalizado = info.expandido
    .replace(/\s+-\s+/g, ", ")
    .replace(/\b\d{5}-?\d{3}\b/g, "")
    .replace(/,\s*,/g, ",")
    .trim();
  queriesTexto.push(
    /brasil|brazil/i.test(normalizado) ? normalizado : `${normalizado}, Brasil`
  );

  for (const q of Array.from(new Set(queriesTexto))) {
    const res = await buscarNominatim(new URLSearchParams({ q }), info);
    if (res) return res;
  }

  // 4. Fallback Photon (com validação rígida de cidade/estado para nunca cair em outra cidade)
  for (const q of Array.from(new Set(queriesTexto))) {
    const resPhoton = await geocodificarPhoton(q, info);
    if (resPhoton) return resPhoton;
  }

  // 5. Último recurso: se sabemos bairro + cidade pelo CEP, localiza o bairro na cidade correta
  if (info.bairro && info.cidade) {
    const qBairro = [info.bairro, info.cidade, info.estado, "Brasil"]
      .filter(Boolean)
      .join(", ");
    const resBairro = await buscarNominatim(
      new URLSearchParams({ q: qBairro }),
      info
    );
    if (resBairro) return resBairro;
  }

  return null;
};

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
    )}&mode=driving&alternatives=true&region=br&units=metric&key=${encodeURIComponent(
      apiKey
    )}`;

    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      status?: string;
      routes?: Array<{ legs?: Array<{ distance?: { value?: number } }> }>;
    };

    if (data.status !== "OK" || !data.routes?.length) return null;

    const distanciasMetros = data.routes
      .map((route) =>
        (route.legs || []).reduce(
          (acc, leg) => acc + (leg.distance?.value || 0),
          0
        )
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
    const body = (await request.json()) as {
      origem?: string;
      destino?: string;
    };
    const origem = (body.origem || "").trim();
    const destino = (body.destino || "").trim();

    if (!origem || !destino) {
      return NextResponse.json(
        {
          error:
            "Informe o endereço do vistoriador e o endereço do cliente.",
        },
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
            ? "Não foi possível localizar o endereço do vistoriador no mapa. Informe rua, cidade e estado (ou CEP) ou preencha o KM manualmente."
            : "Não foi possível localizar o endereço do cliente no mapa. Informe rua, cidade e estado (ou CEP) ou preencha o KM manualmente.",
        },
        { status: 422 }
      );
    }

    try {
      const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${coordOrigem.lon},${coordOrigem.lat};${coordDestino.lon},${coordDestino.lat}?overview=false&alternatives=true`;
      const osrmRes = await fetch(osrmUrl, {
        signal: AbortSignal.timeout(8000),
      });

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

    const haversineKm =
      Math.round(calcularHaversineKm(coordOrigem, coordDestino) * 10) / 10;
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
      {
        error:
          "Erro ao calcular a distância automática. Você pode informar o KM manualmente.",
      },
      { status: 500 }
    );
  }
}
