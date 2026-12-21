"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { db } from "../../../lib/firebase";
import { collection, doc, onSnapshot } from "firebase/firestore";
import {
  formatarDataVistoriaBR,
  formatarTamanhoArquivo,
  type AnexoVistoria,
} from "../../../lib/vistorias";
import type {
  DadosPrestadorPublico,
  ObraPublicaPrestador,
} from "../../../lib/prestadores";

function TelaCarregamento() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 font-sans">
      <div className="w-10 h-10 border-4 border-amber-600 border-t-transparent rounded-full animate-spin mb-3"></div>
      <p className="text-sm text-slate-600 font-medium">
        Carregando agenda de obras...
      </p>
    </div>
  );
}

const formatarLinkWhatsApp = (telefone: string): string | null => {
  const digitos = telefone.replace(/\D/g, "");
  if (digitos.length < 10) return null;
  const comDdi = digitos.startsWith("55") ? digitos : `55${digitos}`;
  return `https://wa.me/${comDdi}`;
};

const isArquivoImagem = (nome: string): boolean => {
  return /\.(png|jpe?g|gif|webp|bmp)$/i.test(nome.trim());
};

const getEtapaBadgeClasses = (etapa: string): string => {
  if (etapa === "Finalizada") {
    return "bg-emerald-100 text-emerald-800 border-emerald-300";
  }
  if (etapa === "Cancelada") {
    return "bg-rose-100 text-rose-800 border-rose-300";
  }
  if (etapa === "Aguardando Instalação") {
    return "bg-violet-100 text-violet-800 border-violet-300";
  }
  if (etapa === "Adiada") {
    return "bg-amber-100 text-amber-900 border-amber-300";
  }
  return "bg-blue-100 text-blue-800 border-blue-300";
};

function PrestadorConteudo() {
  const params = useParams();
  const token =
    typeof params?.token === "string"
      ? params.token
      : Array.isArray(params?.token)
      ? params.token[0]
      : "";

  const [dados, setDados] = useState<DadosPrestadorPublico | null>(null);
  const [carregando, setCarregando] = useState(() => Boolean(token));
  const [naoEncontrado, setNaoEncontrado] = useState(() => !token);
  const [filtroGrupo, setFiltroGrupo] = useState<
    "TODAS" | "ATIVAS" | "FINALIZADAS"
  >("TODAS");

  // Anexos das vistorias vinculadas às obras (em tempo real)
  const [anexosPorTokenVistoria, setAnexosPorTokenVistoria] = useState<
    Record<string, AnexoVistoria[]>
  >({});
  const [obraAnexosAtiva, setObraAnexosAtiva] =
    useState<ObraPublicaPrestador | null>(null);

  useEffect(() => {
    if (!token) return;

    const docRef = doc(db, "prestador_publico", token);
    const unsub = onSnapshot(
      docRef,
      (snap) => {
        if (snap.exists()) {
          setDados(snap.data() as DadosPrestadorPublico);
          setNaoEncontrado(false);
        } else {
          setDados(null);
          setNaoEncontrado(true);
        }
        setCarregando(false);
      },
      (error) => {
        console.error("Erro ao carregar obras do prestador:", error);
        setCarregando(false);
        setNaoEncontrado(true);
      }
    );

    return () => unsub();
  }, [token]);

  const tokensVistoriaKey = useMemo(() => {
    const obras = dados?.obras || [];
    return Array.from(
      new Set(
        obras
          .map((o) => o.vistoriaToken)
          .filter((t): t is string => Boolean(t))
      )
    )
      .sort()
      .join("|");
  }, [dados]);

  useEffect(() => {
    if (!tokensVistoriaKey) return;

    const tokens = tokensVistoriaKey.split("|").filter(Boolean);
    const unsubs = tokens.map((vToken) =>
      onSnapshot(
        collection(db, "vistoriador_publico", vToken, "anexos"),
        (snapshot) => {
          const lista: AnexoVistoria[] = snapshot.docs
            .map((d) => ({
              id: d.id,
              ...(d.data() as Omit<AnexoVistoria, "id">),
            }))
            .sort((a, b) => (b.data || "").localeCompare(a.data || ""));

          setAnexosPorTokenVistoria((prev) => ({ ...prev, [vToken]: lista }));
        },
        (error) => {
          console.warn("Aviso ao ler anexos da vistoria:", error.message);
        }
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [tokensVistoriaKey]);

  const getAnexosDaObra = (obra: ObraPublicaPrestador): AnexoVistoria[] => {
    if (!obra.vistoriaId || !obra.vistoriaToken) return [];
    return (anexosPorTokenVistoria[obra.vistoriaToken] || []).filter(
      (a) => a.vistoriaId === obra.vistoriaId
    );
  };

  const obrasFiltradas = useMemo(() => {
    const lista = dados?.obras || [];
    if (filtroGrupo === "ATIVAS") {
      return lista.filter(
        (o) => o.etapa !== "Finalizada" && o.etapa !== "Cancelada"
      );
    }
    if (filtroGrupo === "FINALIZADAS") {
      return lista.filter((o) => o.etapa === "Finalizada");
    }
    return lista;
  }, [dados, filtroGrupo]);

  const contadores = useMemo(() => {
    const lista = dados?.obras || [];
    return {
      todas: lista.length,
      ativas: lista.filter(
        (o) => o.etapa !== "Finalizada" && o.etapa !== "Cancelada"
      ).length,
      finalizadas: lista.filter((o) => o.etapa === "Finalizada").length,
    };
  }, [dados]);

  if (carregando) {
    return <TelaCarregamento />;
  }

  if (naoEncontrado || !dados) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 font-sans">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 max-w-md w-full text-center space-y-2">
          <div className="text-3xl">🛠️</div>
          <h1 className="text-lg font-bold text-slate-800">
            Link de prestador não encontrado
          </h1>
          <p className="text-xs text-slate-500">
            Verifique se o endereço foi copiado corretamente ou solicite um novo
            link à equipe de operações.
          </p>
        </div>
      </div>
    );
  }

  const hojeIso = new Date().toISOString().split("T")[0];

  return (
    <div className="min-h-screen bg-slate-100 py-5 px-3 sm:px-6 font-sans text-slate-800">
      <div className="max-w-3xl mx-auto space-y-4">
        {/* Cabeçalho do Prestador */}
        <div className="bg-white border border-amber-200 rounded-xl shadow-sm p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <span className="inline-block bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold px-2.5 py-0.5 rounded-full mb-1.5">
                Acompanhamento de Obras — Prestador de Serviços
              </span>
              <h1 className="text-xl font-bold text-slate-900">
                🛠️ {dados.nome}
              </h1>
              {dados.telefone && (
                <p className="text-xs text-slate-600 mt-1">
                  <strong>Telefone:</strong> {dados.telefone}
                </p>
              )}
            </div>

            {dados.atualizadoEm && (
              <span className="text-[11px] text-slate-400">
                Atualizado em{" "}
                {new Date(dados.atualizadoEm).toLocaleString("pt-BR")}
              </span>
            )}
          </div>

          {/* Filtros rápidos */}
          <div className="flex flex-wrap gap-2 mt-4 pt-3 border-t border-slate-100 text-xs">
            <button
              type="button"
              onClick={() => setFiltroGrupo("TODAS")}
              className={`px-3 py-1.5 rounded-lg font-bold border transition ${
                filtroGrupo === "TODAS"
                  ? "bg-slate-800 text-white border-slate-800"
                  : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
              }`}
            >
              Todas ({contadores.todas})
            </button>
            <button
              type="button"
              onClick={() => setFiltroGrupo("ATIVAS")}
              className={`px-3 py-1.5 rounded-lg font-bold border transition ${
                filtroGrupo === "ATIVAS"
                  ? "bg-amber-700 text-white border-amber-700"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
              }`}
            >
              Em Andamento ({contadores.ativas})
            </button>
            <button
              type="button"
              onClick={() => setFiltroGrupo("FINALIZADAS")}
              className={`px-3 py-1.5 rounded-lg font-bold border transition ${
                filtroGrupo === "FINALIZADAS"
                  ? "bg-emerald-700 text-white border-emerald-700"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
              }`}
            >
              Finalizadas ({contadores.finalizadas})
            </button>
          </div>
        </div>

        {/* Lista de Obras */}
        {obrasFiltradas.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            Nenhuma obra atribuída para este filtro no momento.
          </div>
        ) : (
          <div className="space-y-3">
            {obrasFiltradas.map((obra) => {
              const atrasada =
                Boolean(obra.dataInstalacao) &&
                obra.dataInstalacao < hojeIso &&
                obra.etapa !== "Finalizada" &&
                obra.etapa !== "Cancelada";
              const whatsappUrl = obra.telefone
                ? formatarLinkWhatsApp(obra.telefone)
                : null;
              const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                obra.endereco || ""
              )}`;
              const anexosObra = getAnexosDaObra(obra);

              return (
                <div
                  key={obra.id}
                  className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-black bg-slate-800 text-white px-2 py-0.5 rounded">
                        OS #{obra.numeroOS || "-"}
                      </span>
                      <span
                        className={`text-sm font-bold ${
                          atrasada ? "text-red-600" : "text-amber-800"
                        }`}
                      >
                        📅 Instalação:{" "}
                        {obra.dataInstalacao
                          ? formatarDataVistoriaBR(obra.dataInstalacao)
                          : "A definir"}
                      </span>
                      {atrasada && (
                        <span className="text-[10px] bg-red-100 text-red-800 font-bold px-2 py-0.5 rounded">
                          Atrasada
                        </span>
                      )}
                    </div>

                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded-full border ${getEtapaBadgeClasses(
                        obra.etapa
                      )}`}
                    >
                      {obra.etapa || "Em andamento"}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <span className="text-slate-500 block">Cliente</span>
                      <strong className="text-sm text-slate-900">
                        {obra.cliente}
                      </strong>
                      {obra.clienteFinal &&
                        obra.clienteFinal.trim().toLowerCase() !==
                          obra.cliente.trim().toLowerCase() && (
                          <span className="block text-[11px] text-slate-500">
                            Cliente final: {obra.clienteFinal}
                          </span>
                        )}
                    </div>

                    <div>
                      <span className="text-slate-500 block">Telefone</span>
                      {obra.telefone ? (
                        <div className="flex flex-wrap items-center gap-2 mt-0.5">
                          <a
                            href={`tel:${obra.telefone.replace(/\D/g, "")}`}
                            className="font-bold text-blue-700 hover:underline font-mono"
                          >
                            📞 {obra.telefone}
                          </a>
                          {whatsappUrl && (
                            <a
                              href={whatsappUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="bg-green-100 text-green-800 border border-green-300 px-2 py-0.5 rounded font-bold text-[11px] hover:bg-green-200"
                            >
                              WhatsApp
                            </a>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-2">
                      <span className="text-slate-500 block text-[11px]">
                        Módulos
                      </span>
                      <strong className="text-slate-900">
                        {obra.modulos || "-"}
                      </strong>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-2">
                      <span className="text-slate-500 block text-[11px]">
                        Inversor
                      </span>
                      <strong className="text-slate-900">
                        {obra.inversor || "-"}
                      </strong>
                    </div>

                    <div className="sm:col-span-2 bg-slate-50 border border-slate-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-slate-500 block text-[11px]">
                          Endereço da Obra
                        </span>
                        <strong className="text-slate-900 text-xs">
                          📍 {obra.endereco || "-"}
                        </strong>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {obra.vistoriaId && (
                          <button
                            type="button"
                            onClick={() => setObraAnexosAtiva(obra)}
                            className="bg-teal-600 hover:bg-teal-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs whitespace-nowrap transition flex items-center gap-1.5"
                          >
                            <span>📂 Anexos da Vistoria</span>
                            <span className="bg-white/20 text-white px-1.5 rounded-full text-[10px] font-black">
                              {anexosObra.length}
                            </span>
                          </button>
                        )}

                        {obra.endereco && (
                          <a
                            href={mapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs whitespace-nowrap transition"
                          >
                            🗺️ Abrir Mapa
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <p className="text-center text-[11px] text-slate-400 pb-4">
          Atualização automática em tempo real • Controle de Obras
        </p>
      </div>

      {/* MODAL: ANEXOS DA VISTORIA VINCULADA À OS (SOMENTE VISUALIZAÇÃO) */}
      {obraAnexosAtiva && (() => {
        const anexosLista = getAnexosDaObra(obraAnexosAtiva);

        return (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-3 z-50">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[88vh] flex flex-col overflow-hidden">
              <div className="bg-teal-50 border-b border-teal-200 px-4 py-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-bold text-teal-900 text-sm truncate">
                    📂 Anexos da Vistoria — OS #{obraAnexosAtiva.numeroOS || "-"}
                  </h2>
                  <p className="text-[11px] text-teal-700 truncate">
                    Cliente: {obraAnexosAtiva.cliente}
                    {obraAnexosAtiva.vistoriaResumo
                      ? ` • ${obraAnexosAtiva.vistoriaResumo}`
                      : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setObraAnexosAtiva(null)}
                  className="text-red-500 font-bold text-xl px-1 hover:scale-110"
                  aria-label="Fechar"
                >
                  &times;
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-2">
                {anexosLista.length === 0 ? (
                  <p className="text-xs text-slate-400 italic text-center py-8">
                    Nenhum arquivo anexado na vistoria vinculada a esta OS ainda.
                  </p>
                ) : (
                  anexosLista.map((arq) => {
                    const ehImagem = isArquivoImagem(arq.nome);
                    return (
                      <div
                        key={arq.id}
                        className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 flex items-center gap-3 text-xs"
                      >
                        {ehImagem ? (
                          <a
                            href={arq.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-12 h-12 rounded-md overflow-hidden border border-slate-300 bg-white shrink-0 block"
                            title={`Abrir ${arq.nome}`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={arq.url}
                              alt={arq.nome}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          </a>
                        ) : (
                          <div className="w-12 h-12 rounded-md border border-slate-200 bg-white flex items-center justify-center text-lg shrink-0">
                            📄
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <a
                            href={arq.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-bold text-blue-700 hover:underline block truncate"
                            title={arq.nome}
                          >
                            {arq.nome}
                          </a>
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            {arq.data
                              ? new Date(arq.data).toLocaleString("pt-BR")
                              : ""}
                            {arq.tamanho
                              ? ` • ${formatarTamanhoArquivo(arq.tamanho)}`
                              : ""}
                          </p>
                        </div>

                        <a
                          href={arq.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 px-2.5 py-1 rounded font-bold text-[11px] whitespace-nowrap shrink-0"
                        >
                          Abrir ↗
                        </a>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="bg-slate-50 border-t px-4 py-2.5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setObraAnexosAtiva(null)}
                  className="px-4 py-1.5 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded text-xs transition"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

export default function PrestadorPublicoPage() {
  return (
    <Suspense fallback={<TelaCarregamento />}>
      <PrestadorConteudo />
    </Suspense>
  );
}
