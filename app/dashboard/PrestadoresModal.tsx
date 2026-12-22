"use client";

import { useMemo, useState } from "react";
import { db } from "../../lib/firebase";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  updateDoc,
} from "firebase/firestore";
import { gerarTokenSeguro, type Vistoria, type Vistoriador } from "../../lib/vistorias";
import {
  etapaVisivelParaPrestador,
  mascaraTelefonePontos,
  osPertenceAoPrestador,
  sincronizarPrestadorPublico,
  type OSResumoParaPrestador,
  type PrestadorServico,
} from "../../lib/prestadores";

type AbaPrestadores = "prestadores" | "venc_ps";

export interface ItemVencimentoPS {
  id: string;
  numeroOS?: number;
  cliente: string;
  clienteFinal: string;
  instalador: string;
  telefone: string;
  etapa: string;
  valorParcela: string;
  valorTotal: string;
  dataVenc: string;
  parcela: string;
  campoCheck: string;
  valorCheckAtual: boolean;
}

interface PrestadoresModalProps {
  aberto: boolean;
  onFechar: () => void;
  prestadores: PrestadorServico[];
  listaOS: OSResumoParaPrestador[];
  listaVistorias: Vistoria[];
  listaVistoriadores: Vistoriador[];
  vencimentosPS: ItemVencimentoPS[];
  onMarcarPago: (id: string, campoCheck: string, valorAtual: boolean) => void;
  erroPermissao?: string | null;
}

const montarUrlPrestador = (token: string): string => {
  if (!token) return "";
  if (typeof window !== "undefined") {
    return `${window.location.origin}/prestador/${token}`;
  }
  return `/prestador/${token}`;
};

export default function PrestadoresModal({
  aberto,
  onFechar,
  prestadores,
  listaOS,
  listaVistorias,
  listaVistoriadores,
  vencimentosPS,
  onMarcarPago,
  erroPermissao,
}: PrestadoresModalProps) {
  const [aba, setAba] = useState<AbaPrestadores>("prestadores");

  // Formulário de Prestador de Serviços
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [tokenAcompanhamento, setTokenAcompanhamento] = useState("");
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [linkCopiadoId, setLinkCopiadoId] = useState<string | null>(null);

  // Filtro da aba Venc. PS
  const [filtroInstaladorVenc, setFiltroInstaladorVenc] = useState("TODOS");

  const prestadoresOrdenados = useMemo(
    () => [...prestadores].sort((a, b) => a.nome.localeCompare(b.nome)),
    [prestadores]
  );

  const instaladoresDisponiveisVenc = useMemo(() => {
    return Array.from(
      new Set(
        vencimentosPS
          .map((item) => (item.instalador || "").trim())
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));
  }, [vencimentosPS]);

  const vencimentosPSFiltrados = useMemo(() => {
    if (filtroInstaladorVenc === "TODOS") return vencimentosPS;
    return vencimentosPS.filter(
      (item) =>
        (item.instalador || "").trim().toLowerCase() ===
        filtroInstaladorVenc.toLowerCase()
    );
  }, [vencimentosPS, filtroInstaladorVenc]);

  const limparFormulario = () => {
    setEditandoId(null);
    setNome("");
    setTelefone("");
    setTokenAcompanhamento(gerarTokenSeguro());
  };

  const abrirAbaPrestadores = () => {
    if (!tokenAcompanhamento && !editandoId) {
      setTokenAcompanhamento(gerarTokenSeguro());
    }
    setAba("prestadores");
  };

  const editarPrestador = (ps: PrestadorServico) => {
    setEditandoId(ps.id);
    setNome(ps.nome);
    setTelefone(ps.telefone || "");
    setTokenAcompanhamento(ps.tokenAcompanhamento || gerarTokenSeguro());
    setAba("prestadores");
  };

  const salvarPrestador = async (e: React.FormEvent) => {
    e.preventDefault();
    const nomeLimpo = nome.trim();
    const telefoneLimpo = telefone.trim();
    if (!nomeLimpo) return;

    setSalvando(true);
    try {
      const agora = new Date().toISOString();
      const token = tokenAcompanhamento || gerarTokenSeguro();

      if (editandoId) {
        const original = prestadores.find((p) => p.id === editandoId);
        await updateDoc(doc(db, "prestadores_servico", editandoId), {
          nome: nomeLimpo,
          telefone: telefoneLimpo,
          tokenAcompanhamento: token,
          atualizadoEm: agora,
        });

        // Se o nome do prestador mudou, atualiza nas OSs atribuídas a ele
        if (original && original.nome.trim() !== nomeLimpo) {
          const osDoPrestador = listaOS.filter((os) =>
            osPertenceAoPrestador(os, original)
          );
          await Promise.all(
            osDoPrestador.map((os) =>
              updateDoc(doc(db, "ordens_servico", os.id), {
                instalador: nomeLimpo,
                prestadorId: editandoId,
              }).catch(() => {})
            )
          );
        }

        const atualizado: PrestadorServico = {
          id: editandoId,
          nome: nomeLimpo,
          telefone: telefoneLimpo,
          tokenAcompanhamento: token,
          atualizadoEm: agora,
        };

        await sincronizarPrestadorPublico(
          atualizado,
          listaOS,
          listaVistorias,
          listaVistoriadores
        );
      } else {
        const docRef = await addDoc(collection(db, "prestadores_servico"), {
          nome: nomeLimpo,
          telefone: telefoneLimpo,
          tokenAcompanhamento: token,
          criadoEm: agora,
          atualizadoEm: agora,
        });

        const novoPrestador: PrestadorServico = {
          id: docRef.id,
          nome: nomeLimpo,
          telefone: telefoneLimpo,
          tokenAcompanhamento: token,
          criadoEm: agora,
          atualizadoEm: agora,
        };

        await sincronizarPrestadorPublico(
          novoPrestador,
          listaOS,
          listaVistorias,
          listaVistoriadores
        );
      }

      limparFormulario();
    } catch (error) {
      console.error("Erro ao salvar prestador de serviços:", error);
      alert(
        "Erro ao salvar prestador de serviços. Verifique sua conexão ou as regras do Firestore."
      );
    } finally {
      setSalvando(false);
    }
  };

  const excluirPrestador = async (ps: PrestadorServico) => {
    const qtdObras = listaOS.filter((os) =>
      osPertenceAoPrestador(os, ps)
    ).length;

    const msg =
      qtdObras > 0
        ? `O prestador "${ps.nome}" possui ${qtdObras} obra(s) atribuída(s). Deseja excluí-lo mesmo assim?`
        : `Deseja excluir o prestador "${ps.nome}"?`;

    if (!window.confirm(msg)) return;

    try {
      await deleteDoc(doc(db, "prestadores_servico", ps.id));
      if (ps.tokenAcompanhamento) {
        await deleteDoc(
          doc(db, "prestador_publico", ps.tokenAcompanhamento)
        ).catch(() => {});
      }
      if (editandoId === ps.id) {
        limparFormulario();
      }
    } catch (error) {
      console.error("Erro ao excluir prestador de serviços:", error);
      alert("Erro ao excluir prestador de serviços.");
    }
  };

  const copiarLink = async (token: string, chaveId: string) => {
    const url = montarUrlPrestador(token);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopiadoId(chaveId);
      setTimeout(() => {
        setLinkCopiadoId((prev) => (prev === chaveId ? null : prev));
      }, 2500);
    } catch {
      alert(`Link de acompanhamento: ${url}`);
    }
  };

  if (!aberto) return null;

  const tokenAtivoForm = tokenAcompanhamento;
  const linkForm = tokenAtivoForm ? montarUrlPrestador(tokenAtivoForm) : "";

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-3 sm:p-4 z-[70] text-sm">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-6xl h-[88vh] flex flex-col overflow-hidden">
        {/* CABEÇALHO DO MODAL */}
        <div className="bg-amber-50/80 border-b border-amber-200 px-5 py-3 flex flex-wrap justify-between items-center gap-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <h2 className="font-bold text-amber-950 text-base sm:text-lg flex items-center gap-1.5">
              🛠️ Prestadores de Serviços (P. Serviços)
            </h2>
            <span className="bg-white border border-amber-200 text-amber-900 px-2 py-0.5 rounded-full text-[11px] font-bold">
              {prestadores.length}{" "}
              {prestadores.length === 1 ? "cadastrado" : "cadastrados"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={abrirAbaPrestadores}
              className={`px-2.5 py-1.5 rounded text-xs font-bold border transition ${
                aba === "prestadores"
                  ? "bg-amber-700 text-white border-amber-700 shadow-sm"
                  : "bg-white text-amber-900 border-amber-300 hover:bg-amber-100"
              }`}
            >
              🛠️ Prestadores ({prestadores.length})
            </button>

            <button
              type="button"
              onClick={() => {
                setFiltroInstaladorVenc("TODOS");
                setAba("venc_ps");
              }}
              className={`px-2.5 py-1.5 rounded text-xs font-bold border transition ${
                aba === "venc_ps"
                  ? "bg-orange-700 text-white border-orange-700 shadow-sm"
                  : "bg-orange-50 text-orange-900 border-orange-300 hover:bg-orange-100"
              }`}
            >
              ⏳ Venc. PS ({vencimentosPS.length})
            </button>

            <button
              type="button"
              onClick={onFechar}
              title="Fechar"
              className="text-red-500 font-bold text-xl hover:scale-110 ml-2 px-1"
            >
              &times;
            </button>
          </div>
        </div>

        {/* CONTEÚDO */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 flex flex-col gap-4">
          {erroPermissao && (
            <div className="bg-amber-50 border border-amber-300 text-amber-900 px-3 py-2 rounded text-xs font-semibold shrink-0">
              ⚠️ {erroPermissao}
            </div>
          )}

          {/* ABA 1: PRESTADORES DE SERVIÇOS */}
          {aba === "prestadores" && (
            <div className="space-y-4">
              <form
                onSubmit={salvarPrestador}
                className="bg-amber-50/50 border border-amber-200 rounded-lg p-4 space-y-3"
              >
                <div className="flex items-center justify-between border-b border-amber-200 pb-2">
                  <h3 className="font-bold text-amber-950 text-sm">
                    {editandoId
                      ? "✏️ Editar Prestador de Serviços"
                      : "➕ Novo Prestador de Serviços"}
                  </h3>
                  {editandoId ? (
                    <button
                      type="button"
                      onClick={limparFormulario}
                      className="text-xs text-amber-800 font-bold underline"
                    >
                      + Cadastrar outro prestador
                    </button>
                  ) : (
                    !tokenAtivoForm && (
                      <button
                        type="button"
                        onClick={() => setTokenAcompanhamento(gerarTokenSeguro())}
                        className="text-xs text-amber-800 font-bold underline"
                      >
                        Gerar link agora
                      </button>
                    )
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">
                      Nome do Prestador *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Nome completo ou equipe"
                      value={nome}
                      onChange={(e) => {
                        setNome(e.target.value);
                        if (!tokenAcompanhamento) {
                          setTokenAcompanhamento(gerarTokenSeguro());
                        }
                      }}
                      className="w-full border border-gray-300 rounded p-2 bg-white text-black"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-gray-700 mb-1">
                      Telefone (XX.XXXXX.XXXX)
                    </label>
                    <input
                      type="tel"
                      maxLength={13}
                      placeholder="11.99999.9999"
                      value={telefone}
                      onChange={(e) =>
                        setTelefone(mascaraTelefonePontos(e.target.value))
                      }
                      className="w-full border border-gray-300 rounded p-2 bg-white text-black"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <label className="block font-bold text-gray-700 mb-1">
                      Link de Acompanhamento de Obras (para enviar ao prestador)
                    </label>
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        placeholder="Será gerado automaticamente ao preencher o nome..."
                        value={linkForm}
                        className="w-full border border-amber-200 rounded p-2 bg-white text-amber-950 font-mono text-[11px]"
                      />
                      <button
                        type="button"
                        disabled={!tokenAtivoForm}
                        onClick={() =>
                          copiarLink(tokenAtivoForm, "form-prestador")
                        }
                        className="bg-amber-600 hover:bg-amber-700 disabled:bg-gray-300 text-white font-bold px-3 py-2 rounded whitespace-nowrap transition"
                      >
                        {linkCopiadoId === "form-prestador"
                          ? "✓ Copiado!"
                          : "📋 Copiar Link"}
                      </button>
                      {linkForm && (
                        <a
                          href={linkForm}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-bold px-3 py-2 rounded whitespace-nowrap transition"
                        >
                          Abrir ↗
                        </a>
                      )}
                    </div>
                    <p className="text-[11px] text-gray-500 mt-1">
                      Pelo link, o prestador visualiza as obras atribuídas a ele
                      nas etapas <strong>Aguardando Instalação</strong> e{" "}
                      <strong>Adiada</strong> (cliente, telefone, endereço, data
                      de instalação, módulos, inversor) e os anexos da vistoria
                      vinculada à OS.
                    </p>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  {editandoId && (
                    <button
                      type="button"
                      onClick={limparFormulario}
                      className="px-3 py-1.5 border border-gray-300 rounded bg-white text-gray-700 font-bold text-xs hover:bg-gray-100"
                    >
                      Cancelar Edição
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={salvando}
                    className="px-4 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:bg-gray-400 text-white font-bold rounded text-xs transition"
                  >
                    {salvando
                      ? "Salvando..."
                      : editandoId
                      ? "Salvar Prestador"
                      : "Adicionar Prestador"}
                  </button>
                </div>
              </form>

              <div className="border border-gray-200 rounded shadow-sm overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-gray-100 text-gray-800">
                    <tr>
                      <th className="p-2.5 border-b">Nome</th>
                      <th className="p-2.5 border-b">Telefone</th>
                      <th className="p-2.5 border-b">Link de Acompanhamento</th>
                      <th className="p-2.5 border-b text-center">Obras</th>
                      <th className="p-2.5 border-b text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white">
                    {prestadoresOrdenados.map((ps) => {
                      const qtdObras = listaOS.filter(
                        (os) =>
                          osPertenceAoPrestador(os, ps) &&
                          etapaVisivelParaPrestador(os.etapa)
                      ).length;
                      const url = montarUrlPrestador(ps.tokenAcompanhamento);

                      return (
                        <tr
                          key={ps.id}
                          className="border-b hover:bg-gray-50 text-gray-800"
                        >
                          <td className="p-2.5 font-bold text-gray-900">
                            {ps.nome}
                          </td>
                          <td className="p-2.5 text-gray-700 whitespace-nowrap font-mono">
                            {ps.telefone || "-"}
                          </td>
                          <td className="p-2.5">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  copiarLink(ps.tokenAcompanhamento, ps.id)
                                }
                                className="bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 px-2 py-1 rounded text-[11px] font-bold whitespace-nowrap"
                              >
                                {linkCopiadoId === ps.id
                                  ? "✓ Link copiado!"
                                  : "📋 Copiar Link"}
                              </button>
                              <a
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-600 hover:underline text-[11px] font-bold whitespace-nowrap"
                              >
                                Abrir ↗
                              </a>
                            </div>
                          </td>
                          <td className="p-2.5 text-center font-bold text-amber-800">
                            {qtdObras}
                          </td>
                          <td className="p-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex gap-1">
                              <button
                                type="button"
                                onClick={() => editarPrestador(ps)}
                                className="bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 px-2 py-1 rounded text-[11px] font-bold"
                              >
                                ✏️ Editar
                              </button>
                              <button
                                type="button"
                                onClick={() => excluirPrestador(ps)}
                                className="bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 px-2 py-1 rounded text-[11px] font-bold"
                              >
                                🗑️
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}

                    {prestadoresOrdenados.length === 0 && (
                      <tr>
                        <td
                          colSpan={5}
                          className="p-8 text-center text-gray-500 italic"
                        >
                          Nenhum prestador de serviços cadastrado ainda.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ABA 2: VENC. PS (MIGRADO DO CABEÇALHO) */}
          {aba === "venc_ps" && (
            <div className="flex-1 flex flex-col gap-3">
              <div className="flex flex-wrap justify-between items-center gap-2 bg-amber-50/70 border border-amber-200 rounded p-2.5 shrink-0">
                <h3 className="font-bold text-amber-950 text-sm">
                  ⏳ Vencimentos em Aberto — Valor PS (
                  {vencimentosPSFiltrados.length})
                </h3>

                <div className="flex items-center gap-1.5 text-xs">
                  <label className="font-bold text-amber-900">
                    Filtrar Prestador / Instalador:
                  </label>
                  <select
                    value={filtroInstaladorVenc}
                    onChange={(e) => setFiltroInstaladorVenc(e.target.value)}
                    className="border border-amber-300 rounded px-2 py-1 bg-white text-black font-semibold"
                  >
                    <option value="TODOS">
                      Todos ({vencimentosPS.length})
                    </option>
                    {instaladoresDisponiveisVenc.map((inst) => (
                      <option key={inst} value={inst}>
                        {inst}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto flex-1 border border-amber-300 rounded shadow-sm">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-amber-100 text-amber-900 sticky top-0 shadow-sm">
                    <tr>
                      <th className="p-2 border-b">Vencimento (DD/MM)</th>
                      <th className="p-2 border-b">Referência</th>
                      <th className="p-2 border-b">OS / Cliente</th>
                      <th className="p-2 border-b">Cliente Final</th>
                      <th className="p-2 border-b">Telefone</th>
                      <th className="p-2 border-b">Prestador</th>
                      <th className="p-2 border-b">Valor Parcela (50%)</th>
                      <th className="p-2 border-b text-gray-500">
                        Total Lançado
                      </th>
                      <th className="p-2 border-b">Etapa Atual</th>
                      <th className="p-2 border-b text-center">
                        Dar Baixa (Pago)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white">
                    {vencimentosPSFiltrados.map((item, idx) => (
                      <tr
                        key={`${item.id}-${idx}`}
                        className="border-b hover:bg-gray-50 transition text-gray-800"
                      >
                        <td className="p-2 font-bold whitespace-nowrap">
                          <span className="bg-amber-100 text-amber-900 px-2 py-0.5 rounded font-mono border border-amber-300">
                            {item.dataVenc}
                          </span>
                        </td>
                        <td className="p-2 text-gray-600 font-semibold whitespace-nowrap">
                          {item.parcela}
                        </td>
                        <td
                          className="p-2 font-bold text-blue-900 truncate max-w-[180px]"
                          title={item.cliente}
                        >
                          OS {item.numeroOS || "-"} - {item.cliente}
                        </td>
                        <td
                          className="p-2 text-gray-700 truncate max-w-[150px]"
                          title={item.clienteFinal}
                        >
                          {item.clienteFinal}
                        </td>
                        <td className="p-2 font-mono text-gray-700 whitespace-nowrap">
                          {item.telefone || "-"}
                        </td>
                        <td className="p-2 font-semibold text-gray-800 whitespace-nowrap">
                          {item.instalador || "-"}
                        </td>
                        <td className="p-2 font-bold text-red-700 whitespace-nowrap">
                          R$ {item.valorParcela}
                        </td>
                        <td className="p-2 text-gray-500 whitespace-nowrap">
                          R$ {item.valorTotal}
                        </td>
                        <td className="p-2">
                          <span className="bg-gray-100 border border-gray-200 px-1.5 py-0.5 rounded text-[10px] font-bold text-gray-600 whitespace-nowrap">
                            {item.etapa}
                          </span>
                        </td>
                        <td className="p-2 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              onMarcarPago(
                                item.id,
                                item.campoCheck,
                                item.valorCheckAtual
                              )
                            }
                            className="bg-green-100 text-green-800 border border-green-300 px-2 py-1 rounded text-[10px] font-bold hover:bg-green-600 hover:text-white transition whitespace-nowrap"
                          >
                            ✓ Marcar Pago
                          </button>
                        </td>
                      </tr>
                    ))}
                    {vencimentosPSFiltrados.length === 0 && (
                      <tr>
                        <td
                          colSpan={10}
                          className="p-8 text-center text-gray-500 italic"
                        >
                          Nenhum vencimento de PS em aberto para o filtro
                          selecionado!
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
