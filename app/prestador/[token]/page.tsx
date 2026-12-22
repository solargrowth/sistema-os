"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { db, storage } from "../../../lib/firebase";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
} from "firebase/firestore";
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytesResumable,
} from "firebase/storage";
import {
  MAX_TAMANHO_ANEXO_VISTORIA_BYTES,
  MAX_TAMANHO_ANEXO_VISTORIA_LABEL,
  formatarDataVistoriaBR,
  formatarTamanhoArquivo,
  type AnexoVistoria,
} from "../../../lib/vistorias";
import {
  etapaVisivelParaPrestador,
  type AnexoObraPrestador,
  type DadosPrestadorPublico,
  type ObraPublicaPrestador,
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
    "TODAS" | "AGUARDANDO" | "ADIADA"
  >("TODAS");

  // Anexos das vistorias vinculadas às obras (em tempo real)
  const [anexosPorTokenVistoria, setAnexosPorTokenVistoria] = useState<
    Record<string, AnexoVistoria[]>
  >({});
  const [obraAnexosAtiva, setObraAnexosAtiva] =
    useState<ObraPublicaPrestador | null>(null);

  // Anexos enviados pelo próprio Prestador de Serviços (por obra, até 1 GB por arquivo)
  const [anexosPrestador, setAnexosPrestador] = useState<AnexoObraPrestador[]>(
    []
  );
  const [obraUploadAtiva, setObraUploadAtiva] =
    useState<ObraPublicaPrestador | null>(null);
  const [modoModalUpload, setModoModalUpload] = useState<"anexar" | "ver">(
    "anexar"
  );
  const [arquivosFila, setArquivosFila] = useState<File[]>([]);
  const [enviandoArquivos, setEnviandoArquivos] = useState(false);
  const [progressoUpload, setProgressoUpload] = useState("");
  const [percentualUpload, setPercentualUpload] = useState(0);
  const [excluindoAnexoId, setExcluindoAnexoId] = useState<string | null>(null);
  const [mensagemUpload, setMensagemUpload] = useState<{
    tipo: "sucesso" | "erro";
    texto: string;
  } | null>(null);
  const inputArquivosRef = useRef<HTMLInputElement | null>(null);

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

    const anexosRef = collection(db, "prestador_publico", token, "anexos");
    const unsubAnexosPrestador = onSnapshot(
      anexosRef,
      (snapshot) => {
        const lista: AnexoObraPrestador[] = snapshot.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AnexoObraPrestador, "id">),
          }))
          .sort((a, b) => (b.data || "").localeCompare(a.data || ""));
        setAnexosPrestador(lista);
      },
      (error) => {
        console.warn("Aviso ao ler anexos do prestador:", error.message);
      }
    );

    return () => {
      unsub();
      unsubAnexosPrestador();
    };
  }, [token]);

  const abrirModalUpload = (
    obra: ObraPublicaPrestador,
    modo: "anexar" | "ver" = "anexar"
  ) => {
    setObraUploadAtiva(obra);
    setModoModalUpload(modo);
    setArquivosFila([]);
    setProgressoUpload("");
    setPercentualUpload(0);
    setMensagemUpload(null);
    if (inputArquivosRef.current) inputArquivosRef.current.value = "";
  };

  const fecharModalUpload = () => {
    if (enviandoArquivos) return;
    setObraUploadAtiva(null);
    setArquivosFila([]);
    setProgressoUpload("");
    setPercentualUpload(0);
    setMensagemUpload(null);
    if (inputArquivosRef.current) inputArquivosRef.current.value = "";
  };

  const enviarAnexosObra = async () => {
    if (!obraUploadAtiva || !token || arquivosFila.length === 0) return;

    setEnviandoArquivos(true);
    setMensagemUpload(null);
    setPercentualUpload(0);
    let enviados = 0;

    try {
      for (let i = 0; i < arquivosFila.length; i++) {
        const arquivo = arquivosFila[i];
        if (arquivo.size > MAX_TAMANHO_ANEXO_VISTORIA_BYTES) {
          throw new Error(
            `O arquivo "${arquivo.name}" excede o limite máximo de ${MAX_TAMANHO_ANEXO_VISTORIA_LABEL} por arquivo.`
          );
        }

        setPercentualUpload(0);
        setProgressoUpload(
          `Enviando ${i + 1} de ${arquivosFila.length} (0%)...`
        );

        const nomeLimpo = arquivo.name.replace(/[^\w.\-()\s]/g, "_");
        const storagePath = `anexos_prestadores/${token}/${obraUploadAtiva.id}/${Date.now()}_${i}_${nomeLimpo}`;
        const storageRef = ref(storage, storagePath);

        await new Promise<void>((resolve, reject) => {
          const uploadTask = uploadBytesResumable(storageRef, arquivo);
          uploadTask.on(
            "state_changed",
            (snapshot) => {
              const pct =
                snapshot.totalBytes > 0
                  ? Math.round(
                      (snapshot.bytesTransferred / snapshot.totalBytes) * 100
                    )
                  : 0;
              setPercentualUpload(pct);
              setProgressoUpload(
                `Enviando ${i + 1} de ${arquivosFila.length} (${pct}%)...`
              );
            },
            (err) => reject(err),
            () => resolve()
          );
        });

        const url = await getDownloadURL(storageRef);

        await addDoc(collection(db, "prestador_publico", token, "anexos"), {
          osId: obraUploadAtiva.id,
          numeroOS: obraUploadAtiva.numeroOS || 0,
          nome: arquivo.name,
          url,
          storagePath,
          data: new Date().toISOString(),
          tamanho: arquivo.size,
          enviadoPor: dados?.nome || "Prestador de Serviços",
        });

        enviados++;
      }

      setArquivosFila([]);
      if (inputArquivosRef.current) inputArquivosRef.current.value = "";
      setMensagemUpload({
        tipo: "sucesso",
        texto:
          enviados === 1
            ? "1 arquivo anexado com sucesso!"
            : `${enviados} arquivos anexados com sucesso!`,
      });
    } catch (error) {
      console.error("Erro ao enviar anexos do prestador:", error);
      const detalhe =
        error instanceof Error && error.message.includes("excede o limite")
          ? error.message
          : null;
      setMensagemUpload({
        tipo: "erro",
        texto:
          detalhe ||
          (enviados > 0
            ? `${enviados} arquivo(s) enviado(s), mas ocorreu um erro nos demais. Verifique sua conexão ou as regras do Firebase.`
            : "Não foi possível enviar os arquivos. Verifique sua conexão ou se as regras do Firebase Storage e Firestore foram publicadas."),
      });
    } finally {
      setEnviandoArquivos(false);
      setProgressoUpload("");
      setPercentualUpload(0);
    }
  };

  const excluirAnexoObra = async (anexo: AnexoObraPrestador) => {
    if (!token) return;
    if (!window.confirm(`Deseja excluir o arquivo "${anexo.nome}"?`)) return;

    setExcluindoAnexoId(anexo.id);
    setMensagemUpload(null);
    try {
      if (anexo.storagePath) {
        try {
          await deleteObject(ref(storage, anexo.storagePath));
        } catch (storageErr: unknown) {
          const code =
            typeof storageErr === "object" &&
            storageErr !== null &&
            "code" in storageErr
              ? String((storageErr as { code?: string }).code)
              : "";
          if (code !== "storage/object-not-found") {
            throw storageErr;
          }
        }
      }

      await deleteDoc(
        doc(db, "prestador_publico", token, "anexos", anexo.id)
      );
      setMensagemUpload({
        tipo: "sucesso",
        texto: `Arquivo "${anexo.nome}" excluído.`,
      });
    } catch (error) {
      console.error("Erro ao excluir anexo do prestador:", error);
      setMensagemUpload({
        tipo: "erro",
        texto: "Não foi possível excluir o arquivo.",
      });
    } finally {
      setExcluindoAnexoId(null);
    }
  };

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

  const obrasVisiveis = useMemo(() => {
    return (dados?.obras || []).filter((o) =>
      etapaVisivelParaPrestador(o.etapa)
    );
  }, [dados]);

  const obrasFiltradas = useMemo(() => {
    if (filtroGrupo === "AGUARDANDO") {
      return obrasVisiveis.filter(
        (o) =>
          (o.etapa || "")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .trim()
            .toLowerCase() === "aguardando instalacao"
      );
    }
    if (filtroGrupo === "ADIADA") {
      return obrasVisiveis.filter(
        (o) => (o.etapa || "").trim().toLowerCase() === "adiada"
      );
    }
    return obrasVisiveis;
  }, [obrasVisiveis, filtroGrupo]);

  const contadores = useMemo(() => {
    const aguardando = obrasVisiveis.filter(
      (o) =>
        (o.etapa || "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .trim()
          .toLowerCase() === "aguardando instalacao"
    ).length;
    const adiadas = obrasVisiveis.filter(
      (o) => (o.etapa || "").trim().toLowerCase() === "adiada"
    ).length;
    return {
      todas: obrasVisiveis.length,
      aguardando,
      adiadas,
    };
  }, [obrasVisiveis]);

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
              onClick={() => setFiltroGrupo("AGUARDANDO")}
              className={`px-3 py-1.5 rounded-lg font-bold border transition ${
                filtroGrupo === "AGUARDANDO"
                  ? "bg-violet-700 text-white border-violet-700"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
              }`}
            >
              Aguardando Instalação ({contadores.aguardando})
            </button>
            <button
              type="button"
              onClick={() => setFiltroGrupo("ADIADA")}
              className={`px-3 py-1.5 rounded-lg font-bold border transition ${
                filtroGrupo === "ADIADA"
                  ? "bg-amber-700 text-white border-amber-700"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
              }`}
            >
              Adiada ({contadores.adiadas})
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

                        {(() => {
                          const qtdAnexosPS = anexosPrestador.filter(
                            (a) => a.osId === obra.id
                          ).length;
                          return (
                            <button
                              type="button"
                              onClick={() => abrirModalUpload(obra, "anexar")}
                              className="bg-amber-600 hover:bg-amber-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs whitespace-nowrap transition flex items-center gap-1.5"
                            >
                              <span>📎 Anexar Arquivos</span>
                              {qtdAnexosPS > 0 && (
                                <span className="bg-white text-amber-900 px-1.5 rounded-full text-[10px] font-black">
                                  {qtdAnexosPS}
                                </span>
                              )}
                            </button>
                          );
                        })()}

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

      {/* MODAL: ANEXAR / VER ARQUIVOS DO PRESTADOR NA OBRA ESPECÍFICA */}
      {obraUploadAtiva && (() => {
        const anexosDestaObra = anexosPrestador.filter(
          (a) => a.osId === obraUploadAtiva.id
        );

        return (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-3 z-50">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
              <div className="bg-amber-50 border-b border-amber-200 px-4 py-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-bold text-amber-950 text-sm truncate">
                    {modoModalUpload === "ver"
                      ? `📂 Arquivos da Obra — OS #${obraUploadAtiva.numeroOS || "-"}`
                      : `📎 Anexar Arquivos — OS #${obraUploadAtiva.numeroOS || "-"}`}
                  </h2>
                  <p className="text-[11px] text-amber-800 truncate">
                    Cliente: {obraUploadAtiva.cliente} • {obraUploadAtiva.endereco || "-"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={fecharModalUpload}
                  disabled={enviandoArquivos}
                  className="text-red-500 font-bold text-xl px-1 hover:scale-110 disabled:opacity-40"
                  aria-label="Fechar"
                >
                  &times;
                </button>
              </div>

              <div className="bg-slate-50 border-b border-slate-200 px-4 py-2 flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setModoModalUpload("anexar")}
                  className={`px-3 py-1.5 rounded-lg font-bold border transition ${
                    modoModalUpload === "anexar"
                      ? "bg-amber-700 text-white border-amber-700"
                      : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
                  }`}
                >
                  📎 Anexar Arquivos
                </button>
                <button
                  type="button"
                  onClick={() => setModoModalUpload("ver")}
                  className={`px-3 py-1.5 rounded-lg font-bold border transition ${
                    modoModalUpload === "ver"
                      ? "bg-slate-800 text-white border-slate-800"
                      : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
                  }`}
                >
                  📂 Arquivos Enviados ({anexosDestaObra.length})
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-4">
                {mensagemUpload && (
                  <div
                    className={`px-3 py-2 rounded-lg border text-xs font-semibold ${
                      mensagemUpload.tipo === "sucesso"
                        ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                        : "bg-red-50 border-red-300 text-red-800"
                    }`}
                  >
                    {mensagemUpload.tipo === "sucesso" ? "✓ " : "⚠️ "}
                    {mensagemUpload.texto}
                  </div>
                )}

                {modoModalUpload === "anexar" ? (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3">
                    <label className="block text-xs font-bold text-slate-700">
                      Selecionar arquivos para a obra{" "}
                      <span className="text-amber-900">
                        OS #{obraUploadAtiva.numeroOS || "-"} — {obraUploadAtiva.cliente}
                      </span>{" "}
                      (você pode escolher vários de uma vez):
                    </label>

                    <input
                      ref={inputArquivosRef}
                      type="file"
                      multiple
                      disabled={enviandoArquivos}
                      onChange={(e) => {
                        const novos = e.target.files
                          ? Array.from(e.target.files)
                          : [];
                        if (novos.length > 0) {
                          const grandes = novos.filter(
                            (f) => f.size > MAX_TAMANHO_ANEXO_VISTORIA_BYTES
                          );
                          const validos = novos.filter(
                            (f) => f.size <= MAX_TAMANHO_ANEXO_VISTORIA_BYTES
                          );
                          if (grandes.length > 0) {
                            setMensagemUpload({
                              tipo: "erro",
                              texto: `Arquivo(s) acima do limite de ${MAX_TAMANHO_ANEXO_VISTORIA_LABEL} ignorado(s): ${grandes
                                .map((f) => f.name)
                                .join(", ")}`,
                            });
                          }
                          if (validos.length > 0) {
                            setArquivosFila((prev) => [...prev, ...validos]);
                          }
                        }
                        if (inputArquivosRef.current) {
                          inputArquivosRef.current.value = "";
                        }
                      }}
                      className="w-full text-xs border border-slate-300 rounded-lg p-2 bg-white text-black file:mr-3 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-xs file:font-bold file:bg-amber-100 file:text-amber-900 hover:file:bg-amber-200"
                    />
                    <p className="text-[11px] text-slate-500">
                      Limite máximo: <strong>{MAX_TAMANHO_ANEXO_VISTORIA_LABEL}</strong> por arquivo enviado.
                    </p>

                    {enviandoArquivos && (
                      <div className="space-y-1">
                        <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                          <div
                            className="bg-amber-600 h-2 transition-all duration-200"
                            style={{ width: `${percentualUpload}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-amber-900 font-semibold text-center">
                          {progressoUpload || "Enviando arquivos..."}
                        </p>
                      </div>
                    )}

                    {arquivosFila.length > 0 && (
                      <div className="bg-white border border-amber-200 rounded-lg p-2 space-y-1.5 max-h-40 overflow-y-auto">
                        <p className="text-[11px] font-bold text-amber-900">
                          {arquivosFila.length}{" "}
                          {arquivosFila.length === 1
                            ? "arquivo na fila:"
                            : "arquivos na fila:"}
                        </p>
                        {arquivosFila.map((arq, idx) => (
                          <div
                            key={`${arq.name}-${idx}`}
                            className="flex items-center justify-between gap-2 text-[11px] bg-amber-50/70 px-2 py-1 rounded text-slate-800"
                          >
                            <span className="truncate flex-1" title={arq.name}>
                              📄 {arq.name}{" "}
                              <span className="text-slate-400">
                                ({formatarTamanhoArquivo(arq.size)})
                              </span>
                            </span>
                            <button
                              type="button"
                              disabled={enviandoArquivos}
                              onClick={() =>
                                setArquivosFila((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                )
                              }
                              className="text-red-600 hover:text-red-800 font-bold px-1 disabled:opacity-40"
                              title="Remover da fila"
                            >
                              &times;
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={enviarAnexosObra}
                      disabled={arquivosFila.length === 0 || enviandoArquivos}
                      className="w-full bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white font-bold py-2 rounded-lg text-xs transition"
                    >
                      {enviandoArquivos
                        ? progressoUpload || "Enviando arquivos..."
                        : arquivosFila.length > 1
                        ? `Confirmar e Enviar (${arquivosFila.length} arquivos)`
                        : "Confirmar e Enviar Arquivo"}
                    </button>

                    {anexosDestaObra.length > 0 && (
                      <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-[11px]">
                        <span className="text-slate-500">
                          Esta obra já possui{" "}
                          <strong>{anexosDestaObra.length}</strong> arquivo(s) enviado(s).
                        </span>
                        <button
                          type="button"
                          onClick={() => setModoModalUpload("ver")}
                          className="text-amber-800 font-bold hover:underline"
                        >
                          Ver arquivos →
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                      <h3 className="font-bold text-xs text-slate-700">
                        Arquivos exclusivos desta obra ({anexosDestaObra.length})
                      </h3>
                      <button
                        type="button"
                        onClick={() => setModoModalUpload("anexar")}
                        className="text-[11px] font-bold text-amber-800 hover:underline"
                      >
                        + Anexar mais
                      </button>
                    </div>

                    {anexosDestaObra.length === 0 ? (
                      <div className="text-center py-8 space-y-2">
                        <p className="text-xs text-slate-400 italic">
                          Nenhum arquivo anexado nesta obra ainda.
                        </p>
                        <button
                          type="button"
                          onClick={() => setModoModalUpload("anexar")}
                          className="bg-amber-600 hover:bg-amber-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs"
                        >
                          📎 Anexar Arquivos Agora
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-[55vh] overflow-y-auto pr-0.5">
                        {anexosDestaObra.map((arq) => {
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

                              <div className="flex items-center gap-1.5 shrink-0">
                                <a
                                  href={arq.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 px-2 py-1 rounded font-bold text-[11px] whitespace-nowrap"
                                >
                                  Abrir ↗
                                </a>
                                <button
                                  type="button"
                                  onClick={() => excluirAnexoObra(arq)}
                                  disabled={excluindoAnexoId === arq.id}
                                  title="Excluir arquivo"
                                  className="bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 px-1.5 py-1 rounded text-[11px] font-bold disabled:opacity-40"
                                >
                                  {excluindoAnexoId === arq.id ? "..." : "🗑️"}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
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
