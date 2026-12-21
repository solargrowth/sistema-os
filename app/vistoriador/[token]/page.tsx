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
  AnexoVistoria,
  DadosVistoriadorPublico,
  MAX_TAMANHO_ANEXO_VISTORIA_BYTES,
  MAX_TAMANHO_ANEXO_VISTORIA_LABEL,
  STATUS_VISTORIA,
  VistoriaPublicaItem,
  formatarDataVistoriaBR,
  formatarMoedaVistoria,
  formatarTamanhoArquivo,
  getStatusVistoriaClasses,
  parseKmVistoria,
  parseMonetarioVistoria,
} from "../../../lib/vistorias";

function TelaCarregamento() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 font-sans">
      <div className="w-10 h-10 border-4 border-teal-600 border-t-transparent rounded-full animate-spin mb-3"></div>
      <p className="text-sm text-slate-600 font-medium">
        Carregando agenda de vistorias...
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

function VistoriadorConteudo() {
  const params = useParams();
  const token =
    typeof params?.token === "string"
      ? params.token
      : Array.isArray(params?.token)
      ? params.token[0]
      : "";

  const [dados, setDados] = useState<DadosVistoriadorPublico | null>(null);
  const [carregando, setCarregando] = useState(() => Boolean(token));
  const [naoEncontrado, setNaoEncontrado] = useState(() => !token);
  const [filtroStatus, setFiltroStatus] = useState<string>("TODOS");

  // Anexos das vistorias
  const [anexos, setAnexos] = useState<AnexoVistoria[]>([]);
  const [vistoriaAnexoAtiva, setVistoriaAnexoAtiva] =
    useState<VistoriaPublicaItem | null>(null);
  const [modoModalAnexo, setModoModalAnexo] = useState<"anexar" | "ver">(
    "anexar"
  );
  const [arquivosSelecionados, setArquivosSelecionados] = useState<File[]>([]);
  const [enviandoAnexos, setEnviandoAnexos] = useState(false);
  const [progressoUpload, setProgressoUpload] = useState("");
  const [percentualUpload, setPercentualUpload] = useState<number>(0);
  const [excluindoAnexoId, setExcluindoAnexoId] = useState<string | null>(null);
  const [mensagemAnexo, setMensagemAnexo] = useState<{
    tipo: "sucesso" | "erro";
    texto: string;
  } | null>(null);
  const inputArquivosRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!token) {
      return;
    }

    const docRef = doc(db, "vistoriador_publico", token);
    const unsub = onSnapshot(
      docRef,
      (snap) => {
        if (snap.exists()) {
          setDados(snap.data() as DadosVistoriadorPublico);
          setNaoEncontrado(false);
        } else {
          setDados(null);
          setNaoEncontrado(true);
        }
        setCarregando(false);
      },
      (error) => {
        console.error("Erro ao carregar vistorias do vistoriador:", error);
        setCarregando(false);
        setNaoEncontrado(true);
      }
    );

    const anexosRef = collection(db, "vistoriador_publico", token, "anexos");
    const unsubAnexos = onSnapshot(
      anexosRef,
      (snapshot) => {
        const lista: AnexoVistoria[] = snapshot.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AnexoVistoria, "id">),
          }))
          .sort((a, b) => (b.data || "").localeCompare(a.data || ""));
        setAnexos(lista);
      },
      (error) => {
        console.warn("Aviso ao ler anexos da vistoria:", error.message);
      }
    );

    return () => {
      unsub();
      unsubAnexos();
    };
  }, [token]);

  const abrirModalAnexos = (
    vistoria: VistoriaPublicaItem,
    modo: "anexar" | "ver" = "anexar"
  ) => {
    setVistoriaAnexoAtiva(vistoria);
    setModoModalAnexo(modo);
    setArquivosSelecionados([]);
    setProgressoUpload("");
    setPercentualUpload(0);
    setMensagemAnexo(null);
    if (inputArquivosRef.current) inputArquivosRef.current.value = "";
  };

  const fecharModalAnexos = () => {
    if (enviandoAnexos) return;
    setVistoriaAnexoAtiva(null);
    setArquivosSelecionados([]);
    setProgressoUpload("");
    setPercentualUpload(0);
    setMensagemAnexo(null);
    if (inputArquivosRef.current) inputArquivosRef.current.value = "";
  };

  const enviarAnexosVistoria = async () => {
    if (!vistoriaAnexoAtiva || !token || arquivosSelecionados.length === 0) {
      return;
    }

    setEnviandoAnexos(true);
    setMensagemAnexo(null);
    setPercentualUpload(0);
    let enviadosComSucesso = 0;

    try {
      for (let i = 0; i < arquivosSelecionados.length; i++) {
        const arquivo = arquivosSelecionados[i];
        if (arquivo.size > MAX_TAMANHO_ANEXO_VISTORIA_BYTES) {
          throw new Error(
            `O arquivo "${arquivo.name}" excede o limite máximo de ${MAX_TAMANHO_ANEXO_VISTORIA_LABEL} por arquivo.`
          );
        }

        setPercentualUpload(0);
        setProgressoUpload(
          `Enviando ${i + 1} de ${arquivosSelecionados.length} (0%)...`
        );

        const nomeLimpo = arquivo.name.replace(/[^\w.\-()\s]/g, "_");
        const storagePath = `anexos_vistorias/${token}/${vistoriaAnexoAtiva.id}/${Date.now()}_${i}_${nomeLimpo}`;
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
                `Enviando ${i + 1} de ${arquivosSelecionados.length} (${pct}%)...`
              );
            },
            (err) => reject(err),
            () => resolve()
          );
        });

        const url = await getDownloadURL(storageRef);

        await addDoc(collection(db, "vistoriador_publico", token, "anexos"), {
          vistoriaId: vistoriaAnexoAtiva.id,
          nome: arquivo.name,
          url,
          storagePath,
          data: new Date().toISOString(),
          tamanho: arquivo.size,
          enviadoPor: dados?.nome || "Vistoriador",
        });

        enviadosComSucesso++;
      }

      setArquivosSelecionados([]);
      if (inputArquivosRef.current) inputArquivosRef.current.value = "";
      setMensagemAnexo({
        tipo: "sucesso",
        texto:
          enviadosComSucesso === 1
            ? "1 arquivo anexado com sucesso!"
            : `${enviadosComSucesso} arquivos anexados com sucesso!`,
      });
    } catch (error) {
      console.error("Erro ao enviar anexos da vistoria:", error);
      const detalhe =
        error instanceof Error && error.message.includes("excede o limite")
          ? error.message
          : null;
      setMensagemAnexo({
        tipo: "erro",
        texto:
          detalhe ||
          (enviadosComSucesso > 0
            ? `${enviadosComSucesso} arquivo(s) enviado(s), mas ocorreu um erro nos demais. Verifique sua conexão ou as regras do Firebase.`
            : "Não foi possível enviar os arquivos. Verifique sua conexão ou se as regras do Firebase Storage e Firestore foram publicadas."),
      });
    } finally {
      setEnviandoAnexos(false);
      setProgressoUpload("");
      setPercentualUpload(0);
    }
  };

  const excluirAnexoVistoria = async (anexo: AnexoVistoria) => {
    if (!token) return;
    if (!window.confirm(`Deseja excluir o arquivo "${anexo.nome}"?`)) return;

    setExcluindoAnexoId(anexo.id);
    setMensagemAnexo(null);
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
        doc(db, "vistoriador_publico", token, "anexos", anexo.id)
      );
      setMensagemAnexo({
        tipo: "sucesso",
        texto: `Arquivo "${anexo.nome}" excluído.`,
      });
    } catch (error) {
      console.error("Erro ao excluir anexo:", error);
      setMensagemAnexo({
        tipo: "erro",
        texto: "Não foi possível excluir o arquivo.",
      });
    } finally {
      setExcluindoAnexoId(null);
    }
  };

  const vistoriasFiltradas = useMemo(() => {
    const lista = dados?.vistorias || [];
    if (filtroStatus === "TODOS") return lista;
    return lista.filter((v) => v.status === filtroStatus);
  }, [dados, filtroStatus]);

  const contadores = useMemo(() => {
    const lista = dados?.vistorias || [];
    return {
      total: lista.length,
      agendadas: lista.filter((v) => v.status === "Agendada").length,
      verificando: lista.filter((v) => v.status === "Verificando").length,
      concluidas: lista.filter((v) => v.status === "Concluída").length,
    };
  }, [dados]);

  if (carregando) {
    return <TelaCarregamento />;
  }

  if (naoEncontrado || !dados) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 font-sans">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 max-w-md w-full text-center space-y-2">
          <div className="text-3xl">🔍</div>
          <h1 className="text-lg font-bold text-slate-800">
            Link de vistoriador não encontrado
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
        {/* Cabeçalho do Vistoriador */}
        <div className="bg-white border border-teal-200 rounded-xl shadow-sm p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <span className="inline-block bg-teal-100 text-teal-900 border border-teal-300 text-[11px] font-bold px-2.5 py-0.5 rounded-full mb-1.5">
                Agenda do Vistoriador
              </span>
              <h1 className="text-xl font-bold text-slate-900">
                👷 {dados.nome}
              </h1>
              <p className="text-xs text-slate-600 mt-1">
                <strong>Endereço base:</strong> {dados.endereco || "-"}
              </p>
            </div>

            {dados.atualizadoEm && (
              <span className="text-[11px] text-slate-400">
                Atualizado em{" "}
                {new Date(dados.atualizadoEm).toLocaleString("pt-BR")}
              </span>
            )}
          </div>

          {/* Filtros rápidos de status */}
          <div className="flex flex-wrap gap-2 mt-4 pt-3 border-t border-slate-100 text-xs">
            <button
              type="button"
              onClick={() => setFiltroStatus("TODOS")}
              className={`px-3 py-1.5 rounded-lg font-bold border transition ${
                filtroStatus === "TODOS"
                  ? "bg-slate-800 text-white border-slate-800"
                  : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
              }`}
            >
              Todas ({contadores.total})
            </button>

            {STATUS_VISTORIA.map((st) => {
              const qtd = (dados.vistorias || []).filter(
                (v) => v.status === st
              ).length;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFiltroStatus(st)}
                  className={`px-3 py-1.5 rounded-lg font-bold border transition ${
                    filtroStatus === st
                      ? "bg-teal-700 text-white border-teal-700"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {st} ({qtd})
                </button>
              );
            })}
          </div>
        </div>

        {/* Lista de Vistorias */}
        {vistoriasFiltradas.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            Nenhuma vistoria encontrada para este filtro no momento.
          </div>
        ) : (
          <div className="space-y-3">
            {vistoriasFiltradas.map((v) => {
              const atrasada =
                v.status === "Agendada" && Boolean(v.data) && v.data < hojeIso;
              const whatsappUrl = v.telefone
                ? formatarLinkWhatsApp(v.telefone)
                : null;
              const mapsUrl = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(
                dados.endereco || ""
              )}&destination=${encodeURIComponent(
                v.endereco || ""
              )}&travelmode=driving`;

              return (
                <div
                  key={v.id}
                  className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-sm font-bold ${
                          atrasada ? "text-red-600" : "text-teal-800"
                        }`}
                      >
                        📅 {formatarDataVistoriaBR(v.data)}
                      </span>
                      <span className="text-sm font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                        🕒 {v.hora || "-"}
                      </span>
                      {atrasada && (
                        <span className="text-[10px] bg-red-100 text-red-800 font-bold px-2 py-0.5 rounded">
                          Atrasada
                        </span>
                      )}
                    </div>

                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded-full border ${getStatusVistoriaClasses(
                        v.status
                      )}`}
                    >
                      {v.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <span className="text-slate-500 block">Cliente</span>
                      <strong className="text-sm text-slate-900">
                        {v.cliente}
                      </strong>
                    </div>

                    <div>
                      <span className="text-slate-500 block">Solicitante</span>
                      <strong className="text-slate-800">
                        {v.solicitante || "-"}
                      </strong>
                    </div>

                    <div>
                      <span className="text-slate-500 block">Telefone</span>
                      {v.telefone ? (
                        <div className="flex flex-wrap items-center gap-2 mt-0.5">
                          <a
                            href={`tel:${v.telefone.replace(/\D/g, "")}`}
                            className="font-bold text-blue-700 hover:underline"
                          >
                            📞 {v.telefone}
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

                    <div className="flex flex-wrap gap-4">
                      <div>
                        <span className="text-slate-500 block">KM Rodado</span>
                        <strong className="text-slate-800">
                          {v.kmRodado
                            ? `${parseKmVistoria(v.kmRodado)
                                .toFixed(1)
                                .replace(".", ",")} km`
                            : "-"}
                        </strong>
                      </div>

                      <div>
                        <span className="text-slate-500 block">Pedágios</span>
                        <strong className="text-slate-800">
                          {v.pedagios ?? 0}
                        </strong>
                      </div>

                      <div>
                        <span className="text-slate-500 block">
                          Valor da Vistoria
                        </span>
                        <strong className="text-emerald-700">
                          {v.valorTotal
                            ? `R$ ${formatarMoedaVistoria(
                                parseMonetarioVistoria(v.valorTotal)
                              )}`
                            : "-"}
                        </strong>
                      </div>
                    </div>

                    <div className="sm:col-span-2 bg-slate-50 border border-slate-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-slate-500 block text-[11px]">
                          Endereço do Cliente
                        </span>
                        <strong className="text-slate-900 text-xs">
                          📍 {v.endereco}
                        </strong>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {(() => {
                          const qtdAnexos = anexos.filter(
                            (a) => a.vistoriaId === v.id
                          ).length;
                          return (
                            <>
                              <button
                                type="button"
                                onClick={() => abrirModalAnexos(v, "anexar")}
                                className="bg-teal-600 hover:bg-teal-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs whitespace-nowrap transition flex items-center gap-1"
                              >
                                <span>📎 Anexar Arquivos</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => abrirModalAnexos(v, "ver")}
                                className="bg-slate-700 hover:bg-slate-800 text-white font-bold px-3 py-1.5 rounded-lg text-xs whitespace-nowrap transition flex items-center gap-1.5"
                              >
                                <span>📂 Ver Arquivos</span>
                                <span className="bg-white/20 text-white px-1.5 py-0.2 rounded-full text-[10px] font-black">
                                  {qtdAnexos}
                                </span>
                              </button>
                            </>
                          );
                        })()}

                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs whitespace-nowrap transition"
                        >
                          🗺️ Abrir Rota
                        </a>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <p className="text-center text-[11px] text-slate-400 pb-4">
          Atualização automática em tempo real • Controle de Vistorias
        </p>
      </div>

      {/* MODAL: ANEXAR / VER ARQUIVOS DA VISTORIA ESPECÍFICA */}
      {vistoriaAnexoAtiva && (() => {
        const anexosDaVistoria = anexos.filter(
          (a) => a.vistoriaId === vistoriaAnexoAtiva.id
        );

        return (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-3 z-50">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
              <div className="bg-teal-50 border-b border-teal-200 px-4 py-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-bold text-teal-900 text-sm truncate">
                    {modoModalAnexo === "ver"
                      ? `📂 Arquivos Anexados — ${vistoriaAnexoAtiva.cliente}`
                      : `📎 Anexar Arquivos — ${vistoriaAnexoAtiva.cliente}`}
                  </h2>
                  <p className="text-[11px] text-teal-700 truncate">
                    {formatarDataVistoriaBR(vistoriaAnexoAtiva.data)} às{" "}
                    {vistoriaAnexoAtiva.hora || "-"} •{" "}
                    {vistoriaAnexoAtiva.endereco}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={fecharModalAnexos}
                  disabled={enviandoAnexos}
                  className="text-red-500 font-bold text-xl px-1 hover:scale-110 disabled:opacity-40"
                  aria-label="Fechar"
                >
                  &times;
                </button>
              </div>

              {/* Abas internas: Anexar vs Ver Arquivos desta vistoria */}
              <div className="bg-slate-50 border-b border-slate-200 px-4 py-2 flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setModoModalAnexo("anexar")}
                  className={`px-3 py-1.5 rounded-lg font-bold border transition ${
                    modoModalAnexo === "anexar"
                      ? "bg-teal-700 text-white border-teal-700"
                      : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
                  }`}
                >
                  📎 Anexar Arquivos
                </button>
                <button
                  type="button"
                  onClick={() => setModoModalAnexo("ver")}
                  className={`px-3 py-1.5 rounded-lg font-bold border transition ${
                    modoModalAnexo === "ver"
                      ? "bg-slate-800 text-white border-slate-800"
                      : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
                  }`}
                >
                  📂 Ver Arquivos ({anexosDaVistoria.length})
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-4">
                {mensagemAnexo && (
                  <div
                    className={`px-3 py-2 rounded-lg border text-xs font-semibold ${
                      mensagemAnexo.tipo === "sucesso"
                        ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                        : "bg-red-50 border-red-300 text-red-800"
                    }`}
                  >
                    {mensagemAnexo.tipo === "sucesso" ? "✓ " : "⚠️ "}
                    {mensagemAnexo.texto}
                  </div>
                )}

                {modoModalAnexo === "anexar" ? (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3">
                    <label className="block text-xs font-bold text-slate-700">
                      Selecionar arquivos para a vistoria de{" "}
                      <span className="text-teal-800">
                        {vistoriaAnexoAtiva.cliente}
                      </span>{" "}
                      (você pode escolher vários de uma vez):
                    </label>

                    <input
                      ref={inputArquivosRef}
                      type="file"
                      multiple
                      disabled={enviandoAnexos}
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
                            setMensagemAnexo({
                              tipo: "erro",
                              texto: `Arquivo(s) acima do limite de ${MAX_TAMANHO_ANEXO_VISTORIA_LABEL} ignorado(s): ${grandes
                                .map((f) => f.name)
                                .join(", ")}`,
                            });
                          }
                          if (validos.length > 0) {
                            setArquivosSelecionados((prev) => [
                              ...prev,
                              ...validos,
                            ]);
                          }
                        }
                        if (inputArquivosRef.current) {
                          inputArquivosRef.current.value = "";
                        }
                      }}
                      className="w-full text-xs border border-slate-300 rounded-lg p-2 bg-white text-black file:mr-3 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-xs file:font-bold file:bg-teal-100 file:text-teal-900 hover:file:bg-teal-200"
                    />
                    <p className="text-[11px] text-slate-500">
                      Limite máximo: <strong>{MAX_TAMANHO_ANEXO_VISTORIA_LABEL}</strong> por arquivo enviado.
                    </p>

                    {enviandoAnexos && (
                      <div className="space-y-1">
                        <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                          <div
                            className="bg-teal-600 h-2 transition-all duration-200"
                            style={{ width: `${percentualUpload}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-teal-800 font-semibold text-center">
                          {progressoUpload || "Enviando arquivos..."}
                        </p>
                      </div>
                    )}

                    {arquivosSelecionados.length > 0 && (
                      <div className="bg-white border border-teal-200 rounded-lg p-2 space-y-1.5 max-h-40 overflow-y-auto">
                        <p className="text-[11px] font-bold text-teal-900">
                          {arquivosSelecionados.length}{" "}
                          {arquivosSelecionados.length === 1
                            ? "arquivo na fila:"
                            : "arquivos na fila:"}
                        </p>
                        {arquivosSelecionados.map((arq, idx) => (
                          <div
                            key={`${arq.name}-${idx}`}
                            className="flex items-center justify-between gap-2 text-[11px] bg-teal-50/60 px-2 py-1 rounded text-slate-800"
                          >
                            <span className="truncate flex-1" title={arq.name}>
                              📄 {arq.name}{" "}
                              <span className="text-slate-400">
                                ({formatarTamanhoArquivo(arq.size)})
                              </span>
                            </span>
                            <button
                              type="button"
                              disabled={enviandoAnexos}
                              onClick={() =>
                                setArquivosSelecionados((prev) =>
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
                      onClick={enviarAnexosVistoria}
                      disabled={
                        arquivosSelecionados.length === 0 || enviandoAnexos
                      }
                      className="w-full bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 text-white font-bold py-2 rounded-lg text-xs transition"
                    >
                      {enviandoAnexos
                        ? progressoUpload || "Enviando arquivos..."
                        : arquivosSelecionados.length > 1
                        ? `Confirmar e Enviar (${arquivosSelecionados.length} arquivos)`
                        : "Confirmar e Enviar Arquivo"}
                    </button>

                    {anexosDaVistoria.length > 0 && (
                      <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-[11px]">
                        <span className="text-slate-500">
                          Esta vistoria já possui{" "}
                          <strong>{anexosDaVistoria.length}</strong> arquivo(s).
                        </span>
                        <button
                          type="button"
                          onClick={() => setModoModalAnexo("ver")}
                          className="text-teal-700 font-bold hover:underline"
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
                        Arquivos exclusivos desta vistoria (
                        {anexosDaVistoria.length})
                      </h3>
                      <button
                        type="button"
                        onClick={() => setModoModalAnexo("anexar")}
                        className="text-[11px] font-bold text-teal-700 hover:underline"
                      >
                        + Anexar mais
                      </button>
                    </div>

                    {anexosDaVistoria.length === 0 ? (
                      <div className="text-center py-8 space-y-2">
                        <p className="text-xs text-slate-400 italic">
                          Nenhum arquivo anexado nesta vistoria ainda.
                        </p>
                        <button
                          type="button"
                          onClick={() => setModoModalAnexo("anexar")}
                          className="bg-teal-600 hover:bg-teal-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs"
                        >
                          📎 Anexar Arquivos Agora
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-[55vh] overflow-y-auto pr-0.5">
                        {anexosDaVistoria.map((arq) => {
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
                                  onClick={() => excluirAnexoVistoria(arq)}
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

export default function VistoriadorPublicoPage() {
  return (
    <Suspense fallback={<TelaCarregamento />}>
      <VistoriadorConteudo />
    </Suspense>
  );
}
