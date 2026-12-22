import { db } from "./firebase";
import { doc, setDoc } from "firebase/firestore";
import type { Vistoria, Vistoriador } from "./vistorias";

export interface PrestadorServico {
  id: string;
  nome: string;
  telefone: string;
  tokenAcompanhamento: string;
  criadoEm?: string;
  atualizadoEm?: string;
}

export interface ObraPublicaPrestador {
  id: string;
  numeroOS: number;
  cliente: string;
  clienteFinal: string;
  telefone: string;
  endereco: string;
  dataInstalacao: string;
  modulos: string;
  inversor: string;
  etapa: string;
  vistoriaId: string;
  vistoriaToken: string;
  vistoriaResumo: string;
}

export interface AnexoObraPrestador {
  id: string;
  osId: string;
  numeroOS?: number;
  nome: string;
  url: string;
  storagePath: string;
  data: string;
  tamanho?: number;
  enviadoPor?: string;
}

export interface DadosPrestadorPublico {
  prestadorId: string;
  nome: string;
  telefone: string;
  atualizadoEm: string;
  obras: ObraPublicaPrestador[];
}

export interface OSResumoParaPrestador {
  id: string;
  numeroOS?: number;
  cliente?: string;
  clienteFinal?: string;
  telefone?: string;
  endereco?: string;
  dataInstalacao?: string;
  modulos?: string;
  inversor?: string;
  etapa?: string;
  instalador?: string;
  prestadorId?: string;
  vistoriaId?: string;
  vistoriaResumo?: string;
}

/**
 * Formata telefone no padrão XX.XXXXX.XXXX (ex: 11.99360.9546)
 */
export const mascaraTelefonePontos = (valor: string): string => {
  const digitos = valor.replace(/\D/g, "").slice(0, 11);
  if (digitos.length <= 2) return digitos;
  if (digitos.length <= 7) {
    return `${digitos.slice(0, 2)}.${digitos.slice(2)}`;
  }
  return `${digitos.slice(0, 2)}.${digitos.slice(2, 7)}.${digitos.slice(7)}`;
};

export const ETAPAS_VISIVEIS_PRESTADOR = [
  "Aguardando Instalação",
  "Adiada",
] as const;

export const etapaVisivelParaPrestador = (etapa?: string): boolean => {
  if (!etapa) return false;
  const normalizada = etapa
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
  return normalizada === "aguardando instalacao" || normalizada === "adiada";
};

export const osPertenceAoPrestador = (
  os: OSResumoParaPrestador,
  prestador: PrestadorServico
): boolean => {
  if (os.prestadorId && os.prestadorId === prestador.id) {
    return true;
  }
  const instNorm = (os.instalador || "").trim().toLowerCase();
  const nomeNorm = (prestador.nome || "").trim().toLowerCase();
  return Boolean(instNorm && nomeNorm && instNorm === nomeNorm);
};

export const montarObrasPublicasDoPrestador = (
  prestador: PrestadorServico,
  listaOS: OSResumoParaPrestador[],
  listaVistorias: Vistoria[],
  listaVistoriadores: Vistoriador[]
): ObraPublicaPrestador[] => {
  return listaOS
    .filter(
      (os) =>
        osPertenceAoPrestador(os, prestador) &&
        etapaVisivelParaPrestador(os.etapa)
    )
    .map((os) => {
      const vistoriaVinculada =
        (os.vistoriaId
          ? listaVistorias.find((v) => v.id === os.vistoriaId)
          : undefined) || listaVistorias.find((v) => v.osId === os.id);

      const vistoriadorVinculado = vistoriaVinculada
        ? listaVistoriadores.find(
            (vist) => vist.id === vistoriaVinculada.vistoriadorId
          )
        : undefined;

      return {
        id: os.id,
        numeroOS: os.numeroOS || 0,
        cliente: os.cliente || "",
        clienteFinal: os.clienteFinal || "",
        telefone: os.telefone || "",
        endereco: os.endereco || "",
        dataInstalacao: os.dataInstalacao || "",
        modulos: os.modulos || "",
        inversor: os.inversor || "",
        etapa: os.etapa || "",
        vistoriaId: vistoriaVinculada?.id || os.vistoriaId || "",
        vistoriaToken: vistoriadorVinculado?.tokenAcompanhamento || "",
        vistoriaResumo: os.vistoriaResumo || "",
      };
    })
    .sort((a, b) => {
      const dataA = a.dataInstalacao || "9999-99-99";
      const dataB = b.dataInstalacao || "9999-99-99";
      const cmpData = dataA.localeCompare(dataB);
      if (cmpData !== 0) return cmpData;
      return (b.numeroOS || 0) - (a.numeroOS || 0);
    });
};

export const sincronizarPrestadorPublico = async (
  prestador: PrestadorServico,
  listaOS: OSResumoParaPrestador[],
  listaVistorias: Vistoria[],
  listaVistoriadores: Vistoriador[]
): Promise<void> => {
  if (!prestador?.tokenAcompanhamento) return;

  const obras = montarObrasPublicasDoPrestador(
    prestador,
    listaOS,
    listaVistorias,
    listaVistoriadores
  );

  const payload: DadosPrestadorPublico = {
    prestadorId: prestador.id,
    nome: prestador.nome,
    telefone: prestador.telefone || "",
    atualizadoEm: new Date().toISOString(),
    obras,
  };

  await setDoc(
    doc(db, "prestador_publico", prestador.tokenAcompanhamento),
    payload,
    { merge: true }
  );
};
