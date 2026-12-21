import { db } from "./firebase";
import { doc, setDoc } from "firebase/firestore";

export const STATUS_VISTORIA = [
  "Agendada",
  "Verificando",
  "Concluída",
  "Cancelada",
] as const;

export type StatusVistoria = (typeof STATUS_VISTORIA)[number];

export interface Vistoriador {
  id: string;
  nome: string;
  endereco: string;
  tokenAcompanhamento: string;
  criadoEm?: string;
  atualizadoEm?: string;
}

export interface Vistoria {
  id: string;
  data: string;
  hora: string;
  status: StatusVistoria;
  cliente: string;
  telefone: string;
  solicitante: string;
  vistoriadorId: string;
  vistoriadorNome: string;
  vistoriadorEndereco: string;
  endereco: string;
  kmRodado: string;
  pedagios?: number;
  valorTotal: string;
  osId?: string;
  osNumero?: number;
  osCliente?: string;
  criadoEm?: string;
  atualizadoEm?: string;
}

export interface PrincipiosCalculoVistoria {
  custoPorVistoria: string;
  custoPorKm: string;
  custoPorPedagio: string;
  atualizadoEm?: string;
}

export const PRINCIPIOS_CALCULO_INICIAL: PrincipiosCalculoVistoria = {
  custoPorVistoria: "0,00",
  custoPorKm: "0,00",
  custoPorPedagio: "0,00",
};

export interface VistoriaPublicaItem {
  id: string;
  data: string;
  hora: string;
  status: StatusVistoria;
  cliente: string;
  telefone: string;
  solicitante: string;
  endereco: string;
  kmRodado: string;
  pedagios?: number;
  valorTotal: string;
}

export const MAX_TAMANHO_ANEXO_VISTORIA_BYTES = 1024 * 1024 * 1024; // 1 GB por arquivo
export const MAX_TAMANHO_ANEXO_VISTORIA_LABEL = "1 GB";

export const formatarTamanhoArquivo = (bytes?: number): string => {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

export interface AnexoVistoria {
  id: string;
  vistoriaId: string;
  nome: string;
  url: string;
  storagePath: string;
  data: string;
  tamanho?: number;
  enviadoPor?: string;
}

export interface DadosVistoriadorPublico {
  vistoriadorId: string;
  nome: string;
  endereco: string;
  atualizadoEm: string;
  vistorias: VistoriaPublicaItem[];
}

export const gerarTokenSeguro = (tamanho = 18): string => {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let token = "";
  const array = new Uint32Array(tamanho);
  if (typeof window !== "undefined" && window.crypto) {
    window.crypto.getRandomValues(array);
    for (let i = 0; i < array.length; i++) {
      token += chars[array[i] % chars.length];
    }
  } else {
    for (let i = 0; i < tamanho; i++) {
      token += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  return token;
};

export const parseMonetarioVistoria = (valor: string | number | undefined): number => {
  if (!valor) return 0;
  if (typeof valor === "number") return isNaN(valor) ? 0 : valor;
  const str = valor.toString().trim();
  if (str.includes(",")) {
    return parseFloat(str.replace(/\./g, "").replace(",", ".")) || 0;
  }
  return parseFloat(str) || 0;
};

export const formatarMoedaVistoria = (num: number): string => {
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num || 0);
};

export const mascaraMoedaVistoria = (valor: string): string => {
  const apenasNumeros = valor.replace(/\D/g, "");
  if (!apenasNumeros) return "";
  const num = parseFloat(apenasNumeros) / 100;
  return formatarMoedaVistoria(num);
};

export const parseKmVistoria = (valor: string | number | undefined): number => {
  if (!valor) return 0;
  if (typeof valor === "number") return isNaN(valor) ? 0 : valor;
  const normalizado = valor.toString().trim().replace(",", ".");
  const num = parseFloat(normalizado);
  return isNaN(num) ? 0 : num;
};

export const parsePedagiosVistoria = (
  valor: string | number | undefined
): number => {
  if (valor === undefined || valor === null || valor === "") return 0;
  const num = typeof valor === "number" ? valor : parseInt(valor.toString(), 10);
  if (isNaN(num) || num < 0) return 0;
  return Math.floor(num);
};

export const temPrincipiosCalculoAtivos = (
  principios?: PrincipiosCalculoVistoria | null
): boolean => {
  if (!principios) return false;
  return (
    parseMonetarioVistoria(principios.custoPorVistoria) > 0 ||
    parseMonetarioVistoria(principios.custoPorKm) > 0 ||
    parseMonetarioVistoria(principios.custoPorPedagio) > 0
  );
};

export interface ResultadoCalculoVistoria {
  km: number;
  pedagios: number;
  valorBaseVistoria: number;
  valorKm: number;
  valorPedagio: number;
  total: number;
  usandoPrincipios: boolean;
}

export const calcularValorVistoria = (
  kmRodado: string | number | undefined,
  pedagios: string | number | undefined,
  principios?: PrincipiosCalculoVistoria | null,
  valorManualFallback?: string | number
): ResultadoCalculoVistoria => {
  const km = parseKmVistoria(kmRodado);
  const qtdPedagios = parsePedagiosVistoria(pedagios);

  if (temPrincipiosCalculoAtivos(principios) && principios) {
    const custoVistoria = parseMonetarioVistoria(principios.custoPorVistoria);
    const custoKm = parseMonetarioVistoria(principios.custoPorKm);
    const custoPedagio = parseMonetarioVistoria(principios.custoPorPedagio);

    const valorKm = custoKm * km;
    const valorPedagio = custoPedagio * qtdPedagios;
    const total = custoVistoria + valorKm + valorPedagio;

    return {
      km,
      pedagios: qtdPedagios,
      valorBaseVistoria: custoVistoria,
      valorKm,
      valorPedagio,
      total,
      usandoPrincipios: true,
    };
  }

  const manual = parseMonetarioVistoria(valorManualFallback);
  return {
    km,
    pedagios: qtdPedagios,
    valorBaseVistoria: manual,
    valorKm: 0,
    valorPedagio: 0,
    total: manual,
    usandoPrincipios: false,
  };
};

export const formatarDataVistoriaBR = (dataIso?: string): string => {
  if (!dataIso) return "-";
  const d = new Date(`${dataIso}T12:00:00`);
  if (isNaN(d.getTime())) return dataIso;
  return d.toLocaleDateString("pt-BR");
};

export const ordenarVistoriasPorDataHora = (a: Vistoria, b: Vistoria): number => {
  const chaveA = `${a.data || "9999-99-99"} ${a.hora || "99:99"}`;
  const chaveB = `${b.data || "9999-99-99"} ${b.hora || "99:99"}`;
  return chaveA.localeCompare(chaveB);
};

export const getStatusVistoriaClasses = (status: string): string => {
  switch (status) {
    case "Agendada":
      return "bg-blue-100 text-blue-800 border-blue-300";
    case "Verificando":
      return "bg-amber-100 text-amber-800 border-amber-300";
    case "Concluída":
      return "bg-emerald-100 text-emerald-800 border-emerald-300";
    case "Cancelada":
      return "bg-rose-100 text-rose-800 border-rose-300";
    default:
      return "bg-gray-100 text-gray-800 border-gray-300";
  }
};

/**
 * Sincroniza as vistorias atribuídas a um vistoriador no documento público lido por `/vistoriador/[token]`.
 */
export const sincronizarVistoriadorPublico = async (
  vistoriador: Vistoriador,
  todasVistorias: Vistoria[]
): Promise<void> => {
  if (!vistoriador?.tokenAcompanhamento) return;

  const vistoriasDoVistoriador = todasVistorias
    .filter((v) => v.vistoriadorId === vistoriador.id)
    .sort(ordenarVistoriasPorDataHora)
    .map((v) => ({
      id: v.id,
      data: v.data || "",
      hora: v.hora || "",
      status: v.status || "Agendada",
      cliente: v.cliente || "",
      telefone: v.telefone || "",
      solicitante: v.solicitante || "",
      endereco: v.endereco || "",
      kmRodado: v.kmRodado || "",
      pedagios: parsePedagiosVistoria(v.pedagios),
      valorTotal: v.valorTotal || "",
    }));

  const payload: DadosVistoriadorPublico = {
    vistoriadorId: vistoriador.id,
    nome: vistoriador.nome,
    endereco: vistoriador.endereco,
    atualizadoEm: new Date().toISOString(),
    vistorias: vistoriasDoVistoriador,
  };

  await setDoc(doc(db, "vistoriador_publico", vistoriador.tokenAcompanhamento), payload, {
    merge: true,
  });
};
