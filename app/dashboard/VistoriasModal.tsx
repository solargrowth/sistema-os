"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { auth, db, storage } from "../../lib/firebase";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytesResumable,
} from "firebase/storage";
import {
  AnexoVistoria,
  MAX_TAMANHO_ANEXO_VISTORIA_BYTES,
  MAX_TAMANHO_ANEXO_VISTORIA_LABEL,
  PRINCIPIOS_CALCULO_INICIAL,
  PrincipiosCalculoVistoria,
  STATUS_VISTORIA,
  StatusVistoria,
  Vistoria,
  Vistoriador,
  calcularValorVistoria,
  formatarDataVistoriaBR,
  formatarMoedaVistoria,
  gerarTokenSeguro,
  getStatusVistoriaClasses,
  mascaraMoedaVistoria,
  ordenarVistoriasPorDataHora,
  parseMonetarioVistoria,
  parsePedagiosVistoria,
  sincronizarVistoriadorPublico,
  temPrincipiosCalculoAtivos,
} from "../../lib/vistorias";

type AbaVistorias =
  | "lista"
  | "nova_vistoria"
  | "vistoriadores"
  | "relatorio"
  | "configuracoes";

const IconeEngrenagem = () => (
  <svg
    className="w-4 h-4"
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
    />
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
    />
  </svg>
);

interface VistoriasModalProps {
  aberto: boolean;
  onFechar: () => void;
  vistorias: Vistoria[];
  vistoriadores: Vistoriador[];
  principiosCalculo: PrincipiosCalculoVistoria;
  onPrincipiosAtualizados: (novo: PrincipiosCalculoVistoria) => void;
  erroPermissao?: string | null;
}

interface FormVistoriaState {
  data: string;
  hora: string;
  status: StatusVistoria;
  cliente: string;
  telefone: string;
  solicitante: string;
  vistoriadorId: string;
  endereco: string;
  kmRodado: string;
  pedagios: string;
  valorTotal: string;
}

const valorInicialVistoria = (dataPadrao = ""): FormVistoriaState => ({
  data: dataPadrao,
  hora: "09:00",
  status: "Agendada",
  cliente: "",
  telefone: "",
  solicitante: "",
  vistoriadorId: "",
  endereco: "",
  kmRodado: "",
  pedagios: "0",
  valorTotal: "",
});

const montarUrlAcompanhamento = (token: string): string => {
  if (!token) return "";
  if (typeof window !== "undefined") {
    return `${window.location.origin}/vistoriador/${token}`;
  }
  return `/vistoriador/${token}`;
};

export default function VistoriasModal({
  aberto,
  onFechar,
  vistorias,
  vistoriadores,
  principiosCalculo,
  onPrincipiosAtualizados,
  erroPermissao,
}: VistoriasModalProps) {
  const [aba, setAba] = useState<AbaVistorias>("lista");

  // Filtros da tela principal
  const [filtroVistoriador, setFiltroVistoriador] = useState<string>("TODOS");
  const [filtroStatus, setFiltroStatus] = useState<string>("TODOS");

  // Formulário de Vistoria
  const [formVistoria, setFormVistoria] = useState<FormVistoriaState>(
    valorInicialVistoria
  );
  const [editandoVistoriaId, setEditandoVistoriaId] = useState<string | null>(
    null
  );
  const [salvandoVistoria, setSalvandoVistoria] = useState(false);

  // Cálculo automático de KM
  const [calculandoKm, setCalculandoKm] = useState(false);
  const [statusCalculoKm, setStatusCalculoKm] = useState<string>("");
  const [erroCalculoKm, setErroCalculoKm] = useState<string>("");
  const [rotaResolvidaInfo, setRotaResolvidaInfo] = useState<string>("");
  const ultimaRotaCalculadaRef = useRef<string>("");

  // Formulário de Vistoriador
  const [nomeVistoriador, setNomeVistoriador] = useState("");
  const [enderecoVistoriador, setEnderecoVistoriador] = useState("");
  const [tokenVistoriador, setTokenVistoriador] = useState("");
  const [editandoVistoriadorId, setEditandoVistoriadorId] = useState<
    string | null
  >(null);
  const [salvandoVistoriador, setSalvandoVistoriador] = useState(false);
  const [linkCopiadoId, setLinkCopiadoId] = useState<string | null>(null);

  // Relatório de Vistorias Concluídas
  const [relInicio, setRelInicio] = useState("");
  const [relFim, setRelFim] = useState("");
  const [relVistoriadorId, setRelVistoriadorId] = useState<string>("TODOS");
  const [exportandoPdf, setExportandoPdf] = useState(false);

  // Configuração de Princípios de Cálculo (Engrenagem)
  const [formPrincipios, setFormPrincipios] =
    useState<PrincipiosCalculoVistoria>(PRINCIPIOS_CALCULO_INICIAL);
  const [salvandoPrincipios, setSalvandoPrincipios] = useState(false);
  const [avisoPrincipios, setAvisoPrincipios] = useState<{
    tipo: "sucesso" | "alerta";
    texto: string;
  } | null>(null);
  const [simKm, setSimKm] = useState("20");
  const [simPedagios, setSimPedagios] = useState("1");

  // Anexos das vistorias (enviados pelo vistoriador ou pela equipe)
  const [anexosPorToken, setAnexosPorToken] = useState<
    Record<string, AnexoVistoria[]>
  >({});
  const [vistoriaAnexosModal, setVistoriaAnexosModal] =
    useState<Vistoria | null>(null);
  const [arquivosAdminFila, setArquivosAdminFila] = useState<File[]>([]);
  const [enviandoAnexoAdmin, setEnviandoAnexoAdmin] = useState(false);
  const [progressoAnexoAdmin, setProgressoAnexoAdmin] = useState("");
  const [excluindoAnexoAdminId, setExcluindoAnexoAdminId] = useState<
    string | null
  >(null);
  const inputAnexoAdminRef = useRef<HTMLInputElement | null>(null);

  const tokensVistoriadoresKey = useMemo(
    () =>
      vistoriadores
        .map((v) => v.tokenAcompanhamento)
        .filter(Boolean)
        .sort()
        .join("|"),
    [vistoriadores]
  );

  useEffect(() => {
    if (!aberto || !tokensVistoriadoresKey) return;

    const tokens = tokensVistoriadoresKey.split("|").filter(Boolean);
    const unsubs = tokens.map((tok) =>
      onSnapshot(
        collection(db, "vistoriador_publico", tok, "anexos"),
        (snapshot) => {
          const lista: AnexoVistoria[] = snapshot.docs
            .map((d) => ({
              id: d.id,
              ...(d.data() as Omit<AnexoVistoria, "id">),
            }))
            .sort((a, b) => (b.data || "").localeCompare(a.data || ""));

          setAnexosPorToken((prev) => ({ ...prev, [tok]: lista }));
        },
        (error) => {
          console.warn(
            `Aviso ao ler anexos do vistoriador (${tok}):`,
            error.message
          );
        }
      )
    );

    return () => {
      unsubs.forEach((unsub) => unsub());
    };
  }, [aberto, tokensVistoriadoresKey]);

  const getTokenDaVistoria = (vistoria: Vistoria): string => {
    const vObj = vistoriadores.find((item) => item.id === vistoria.vistoriadorId);
    return vObj?.tokenAcompanhamento || "";
  };

  const getAnexosDaVistoria = (vistoria: Vistoria): AnexoVistoria[] => {
    const tok = getTokenDaVistoria(vistoria);
    if (!tok) return [];
    return (anexosPorToken[tok] || []).filter(
      (a) => a.vistoriaId === vistoria.id
    );
  };

  const enviarAnexosAdmin = async () => {
    if (!vistoriaAnexosModal || arquivosAdminFila.length === 0) return;
    const tok = getTokenDaVistoria(vistoriaAnexosModal);
    if (!tok) {
      alert(
        "Não foi possível localizar o token do vistoriador vinculado a esta vistoria."
      );
      return;
    }

    setEnviandoAnexoAdmin(true);
    try {
      for (let i = 0; i < arquivosAdminFila.length; i++) {
        const arquivo = arquivosAdminFila[i];
        if (arquivo.size > MAX_TAMANHO_ANEXO_VISTORIA_BYTES) {
          alert(
            `O arquivo "${arquivo.name}" excede o limite máximo de ${MAX_TAMANHO_ANEXO_VISTORIA_LABEL} por arquivo.`
          );
          continue;
        }
        setProgressoAnexoAdmin(
          `Enviando ${i + 1} de ${arquivosAdminFila.length} (0%)...`
        );

        const nomeLimpo = arquivo.name.replace(/[^\w.\-()\s]/g, "_");
        const storagePath = `anexos_vistorias/${tok}/${vistoriaAnexosModal.id}/${Date.now()}_${i}_${nomeLimpo}`;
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
              setProgressoAnexoAdmin(
                `Enviando ${i + 1} de ${arquivosAdminFila.length} (${pct}%)...`
              );
            },
            (err) => reject(err),
            () => resolve()
          );
        });

        const url = await getDownloadURL(storageRef);

        await addDoc(collection(db, "vistoriador_publico", tok, "anexos"), {
          vistoriaId: vistoriaAnexosModal.id,
          nome: arquivo.name,
          url,
          storagePath,
          data: new Date().toISOString(),
          tamanho: arquivo.size,
          enviadoPor: auth.currentUser?.email || "Equipe",
        });
      }

      setArquivosAdminFila([]);
      if (inputAnexoAdminRef.current) inputAnexoAdminRef.current.value = "";
    } catch (error) {
      console.error("Erro ao enviar anexos da vistoria:", error);
      alert(
        "Erro ao enviar arquivo(s). Verifique sua conexão ou as regras do Firebase Storage e Firestore."
      );
    } finally {
      setEnviandoAnexoAdmin(false);
      setProgressoAnexoAdmin("");
    }
  };

  const excluirAnexoAdmin = async (
    vistoria: Vistoria,
    anexo: AnexoVistoria
  ) => {
    const tok = getTokenDaVistoria(vistoria);
    if (!tok) return;
    if (!window.confirm(`Deseja excluir o arquivo "${anexo.nome}"?`)) return;

    setExcluindoAnexoAdminId(anexo.id);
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
        doc(db, "vistoriador_publico", tok, "anexos", anexo.id)
      );
    } catch (error) {
      console.error("Erro ao excluir anexo da vistoria:", error);
      alert("Não foi possível excluir o arquivo.");
    } finally {
      setExcluindoAnexoAdminId(null);
    }
  };

  const vistoriadoresOrdenados = useMemo(
    () => [...vistoriadores].sort((a, b) => a.nome.localeCompare(b.nome)),
    [vistoriadores]
  );

  const vistoriadorSelecionadoForm = useMemo(
    () => vistoriadores.find((v) => v.id === formVistoria.vistoriadorId) || null,
    [vistoriadores, formVistoria.vistoriadorId]
  );

  const nomesVistoriadoresFiltro = useMemo(() => {
    const setNomes = new Set<string>();
    vistoriadores.forEach((v) => {
      if (v.nome.trim()) setNomes.add(v.nome.trim());
    });
    vistorias.forEach((v) => {
      if (v.vistoriadorNome?.trim()) setNomes.add(v.vistoriadorNome.trim());
    });
    return Array.from(setNomes).sort((a, b) => a.localeCompare(b));
  }, [vistoriadores, vistorias]);

  const vistoriasFiltradas = useMemo(() => {
    return [...vistorias]
      .filter((v) => {
        if (
          filtroVistoriador !== "TODOS" &&
          (v.vistoriadorNome || "").trim().toLowerCase() !==
            filtroVistoriador.toLowerCase()
        ) {
          return false;
        }
        if (filtroStatus !== "TODOS" && v.status !== filtroStatus) {
          return false;
        }
        return true;
      })
      .sort(ordenarVistoriasPorDataHora);
  }, [vistorias, filtroVistoriador, filtroStatus]);

  const calcularDistanciaAutomatica = async (
    origem: string,
    destino: string,
    forcar = false
  ) => {
    const o = origem.trim();
    const d = destino.trim();
    if (!o || !d) return;

    const chave = `${o.toLowerCase()}||${d.toLowerCase()}`;
    if (!forcar && ultimaRotaCalculadaRef.current === chave) {
      return;
    }

    setCalculandoKm(true);
    setErroCalculoKm("");
    setRotaResolvidaInfo("");
    setStatusCalculoKm("Calculando trajeto mais curto...");

    try {
      const res = await fetch("/api/distancia", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ origem: o, destino: d }),
      });

      const data = (await res.json()) as {
        km?: number;
        kmFormatado?: string;
        metodo?: string;
        origemResolvida?: string;
        destinoResolvido?: string;
        error?: string;
      };

      if (!res.ok) {
        setErroCalculoKm(
          data.error ||
            "Não foi possível calcular a distância automaticamente."
        );
        setStatusCalculoKm("");
        return;
      }

      if (typeof data.km === "number") {
        ultimaRotaCalculadaRef.current = chave;
        const kmStr = data.km.toFixed(1).replace(".", ",");
        setFormVistoria((prev) => {
          const proximo: FormVistoriaState = {
            ...prev,
            kmRodado: kmStr,
          };
          if (temPrincipiosCalculoAtivos(principiosCalculo)) {
            const calc = calcularValorVistoria(
              kmStr,
              prev.pedagios,
              principiosCalculo
            );
            proximo.valorTotal = formatarMoedaVistoria(calc.total);
          }
          return proximo;
        });
        setStatusCalculoKm(
          data.metodo === "estimativa_reta"
            ? "Distância estimada (linha reta - ajuste se necessário)"
            : "Calculado automaticamente pelo trajeto mais curto"
        );
        if (data.origemResolvida && data.destinoResolvido) {
          setRotaResolvidaInfo(
            `Origem: ${data.origemResolvida} → Destino: ${data.destinoResolvido}`
          );
        }
      }
    } catch {
      setErroCalculoKm(
        "Falha ao consultar o cálculo de rota. Preencha o KM manualmente se necessário."
      );
      setStatusCalculoKm("");
    } finally {
      setCalculandoKm(false);
    }
  };

  // Dispara cálculo automático quando vistoriador + endereço do cliente estiverem preenchidos
  useEffect(() => {
    if (!aberto || aba !== "nova_vistoria") return;
    if (!vistoriadorSelecionadoForm?.endereco?.trim()) return;
    if (formVistoria.endereco.trim().length < 6) return;

    const timer = setTimeout(() => {
      calcularDistanciaAutomatica(
        vistoriadorSelecionadoForm.endereco,
        formVistoria.endereco
      );
    }, 800);

    return () => clearTimeout(timer);
  }, [
    aberto,
    aba,
    vistoriadorSelecionadoForm?.endereco,
    formVistoria.endereco,
  ]);

  const abrirNovaVistoria = () => {
    setEditandoVistoriaId(null);
    const inicial = valorInicialVistoria(
      new Date().toISOString().split("T")[0]
    );
    if (temPrincipiosCalculoAtivos(principiosCalculo)) {
      const calc = calcularValorVistoria(0, 0, principiosCalculo);
      inicial.valorTotal = formatarMoedaVistoria(calc.total);
    }
    setFormVistoria(inicial);
    setStatusCalculoKm("");
    setErroCalculoKm("");
    setRotaResolvidaInfo("");
    ultimaRotaCalculadaRef.current = "";
    setAba("nova_vistoria");
  };

  const abrirEdicaoVistoria = (vistoria: Vistoria) => {
    setEditandoVistoriaId(vistoria.id);
    setFormVistoria({
      data: vistoria.data || "",
      hora: vistoria.hora || "",
      status: vistoria.status || "Agendada",
      cliente: vistoria.cliente || "",
      telefone: vistoria.telefone || "",
      solicitante: vistoria.solicitante || "",
      vistoriadorId: vistoria.vistoriadorId || "",
      endereco: vistoria.endereco || "",
      kmRodado: vistoria.kmRodado || "",
      pedagios: String(parsePedagiosVistoria(vistoria.pedagios)),
      valorTotal: vistoria.valorTotal || "",
    });
    const chaveAtual = `${(vistoria.vistoriadorEndereco || "")
      .trim()
      .toLowerCase()}||${(vistoria.endereco || "").trim().toLowerCase()}`;
    ultimaRotaCalculadaRef.current = chaveAtual;
    setStatusCalculoKm("");
    setErroCalculoKm("");
    setRotaResolvidaInfo("");
    setAba("nova_vistoria");
  };

  const abrirAbaVistoriadores = () => {
    setEditandoVistoriadorId(null);
    setNomeVistoriador("");
    setEnderecoVistoriador("");
    setTokenVistoriador(gerarTokenSeguro());
    setAba("vistoriadores");
  };

  const salvarVistoria = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vistoriadorSelecionadoForm) {
      alert("Selecione um vistoriador cadastrado.");
      return;
    }

    setSalvandoVistoria(true);
    try {
      const agora = new Date().toISOString();
      const vistoriaOriginal = editandoVistoriaId
        ? vistorias.find((v) => v.id === editandoVistoriaId)
        : undefined;

      const qtdPedagios = parsePedagiosVistoria(formVistoria.pedagios);
      const dadosSalvar = {
        data: formVistoria.data,
        hora: formVistoria.hora,
        status: formVistoria.status,
        cliente: formVistoria.cliente.trim(),
        telefone: formVistoria.telefone.trim(),
        solicitante: formVistoria.solicitante.trim(),
        vistoriadorId: vistoriadorSelecionadoForm.id,
        vistoriadorNome: vistoriadorSelecionadoForm.nome,
        vistoriadorEndereco: vistoriadorSelecionadoForm.endereco,
        endereco: formVistoria.endereco.trim(),
        kmRodado: formVistoria.kmRodado.trim(),
        pedagios: qtdPedagios,
        valorTotal: formVistoria.valorTotal.trim(),
        atualizadoEm: agora,
      };

      let listaAtualizada: Vistoria[];

      if (editandoVistoriaId) {
        await updateDoc(doc(db, "vistorias", editandoVistoriaId), dadosSalvar);
        listaAtualizada = vistorias.map((v) =>
          v.id === editandoVistoriaId ? { ...v, ...dadosSalvar } : v
        );
      } else {
        const docRef = await addDoc(collection(db, "vistorias"), {
          ...dadosSalvar,
          criadoEm: agora,
        });
        listaAtualizada = [
          ...vistorias,
          { id: docRef.id, ...dadosSalvar, criadoEm: agora },
        ];
      }

      await sincronizarVistoriadorPublico(
        vistoriadorSelecionadoForm,
        listaAtualizada
      );

      // Se a vistoria mudou de vistoriador na edição, atualiza também o link do vistoriador anterior
      if (
        vistoriaOriginal &&
        vistoriaOriginal.vistoriadorId &&
        vistoriaOriginal.vistoriadorId !== vistoriadorSelecionadoForm.id
      ) {
        const vistoriadorAnterior = vistoriadores.find(
          (v) => v.id === vistoriaOriginal.vistoriadorId
        );
        if (vistoriadorAnterior) {
          await sincronizarVistoriadorPublico(
            vistoriadorAnterior,
            listaAtualizada
          );
        }
      }

      setAba("lista");
      setEditandoVistoriaId(null);
      setFormVistoria(valorInicialVistoria());
    } catch (error) {
      console.error("Erro ao salvar vistoria:", error);
      alert("Erro ao salvar vistoria.");
    } finally {
      setSalvandoVistoria(false);
    }
  };

  const alterarStatusRapido = async (
    vistoria: Vistoria,
    novoStatus: StatusVistoria
  ) => {
    try {
      const agora = new Date().toISOString();
      await updateDoc(doc(db, "vistorias", vistoria.id), {
        status: novoStatus,
        atualizadoEm: agora,
      });

      const vistoriadorObj = vistoriadores.find(
        (v) => v.id === vistoria.vistoriadorId
      );
      if (vistoriadorObj) {
        const listaAtualizada = vistorias.map((v) =>
          v.id === vistoria.id
            ? { ...v, status: novoStatus, atualizadoEm: agora }
            : v
        );
        await sincronizarVistoriadorPublico(vistoriadorObj, listaAtualizada);
      }
    } catch (error) {
      console.error("Erro ao atualizar status da vistoria:", error);
      alert("Erro ao atualizar status da vistoria.");
    }
  };

  const excluirVistoria = async (vistoria: Vistoria) => {
    if (
      !window.confirm(
        `Deseja excluir a vistoria do cliente "${vistoria.cliente}"?`
      )
    ) {
      return;
    }

    try {
      await deleteDoc(doc(db, "vistorias", vistoria.id));
      if (vistoria.osId) {
        await updateDoc(doc(db, "ordens_servico", vistoria.osId), {
          vistoriaId: "",
          vistoriaResumo: "",
        }).catch(() => {});
      }
      const vistoriadorObj = vistoriadores.find(
        (v) => v.id === vistoria.vistoriadorId
      );
      if (vistoriadorObj) {
        const listaAtualizada = vistorias.filter((v) => v.id !== vistoria.id);
        await sincronizarVistoriadorPublico(vistoriadorObj, listaAtualizada);
      }
    } catch (error) {
      console.error("Erro ao excluir vistoria:", error);
      alert("Erro ao excluir vistoria.");
    }
  };

  const salvarVistoriador = async (e: React.FormEvent) => {
    e.preventDefault();
    const nome = nomeVistoriador.trim();
    const endereco = enderecoVistoriador.trim();
    if (!nome || !endereco) return;

    setSalvandoVistoriador(true);
    try {
      const agora = new Date().toISOString();
      const token = tokenVistoriador || gerarTokenSeguro();

      if (editandoVistoriadorId) {
        await updateDoc(doc(db, "vistoriadores", editandoVistoriadorId), {
          nome,
          endereco,
          tokenAcompanhamento: token,
          atualizadoEm: agora,
        });

        const vistoriadorAtualizado: Vistoriador = {
          id: editandoVistoriadorId,
          nome,
          endereco,
          tokenAcompanhamento: token,
          atualizadoEm: agora,
        };

        // Atualiza nome/endereço espelhados nas vistorias desse vistoriador
        const vistoriasParaAtualizar = vistorias.filter(
          (v) => v.vistoriadorId === editandoVistoriadorId
        );
        await Promise.all(
          vistoriasParaAtualizar.map((v) =>
            updateDoc(doc(db, "vistorias", v.id), {
              vistoriadorNome: nome,
              vistoriadorEndereco: endereco,
            })
          )
        );

        await sincronizarVistoriadorPublico(vistoriadorAtualizado, vistorias);
      } else {
        const docRef = await addDoc(collection(db, "vistoriadores"), {
          nome,
          endereco,
          tokenAcompanhamento: token,
          criadoEm: agora,
          atualizadoEm: agora,
        });

        const novoVistoriador: Vistoriador = {
          id: docRef.id,
          nome,
          endereco,
          tokenAcompanhamento: token,
          criadoEm: agora,
          atualizadoEm: agora,
        };

        await sincronizarVistoriadorPublico(novoVistoriador, vistorias);
      }

      setEditandoVistoriadorId(null);
      setNomeVistoriador("");
      setEnderecoVistoriador("");
      setTokenVistoriador(gerarTokenSeguro());
    } catch (error) {
      console.error("Erro ao salvar vistoriador:", error);
      alert("Erro ao salvar vistoriador.");
    } finally {
      setSalvandoVistoriador(false);
    }
  };

  const editarVistoriador = (v: Vistoriador) => {
    setEditandoVistoriadorId(v.id);
    setNomeVistoriador(v.nome);
    setEnderecoVistoriador(v.endereco);
    setTokenVistoriador(v.tokenAcompanhamento || gerarTokenSeguro());
  };

  const excluirVistoriador = async (v: Vistoriador) => {
    const qtdAtribuidas = vistorias.filter(
      (item) => item.vistoriadorId === v.id
    ).length;

    const msg =
      qtdAtribuidas > 0
        ? `O vistoriador "${v.nome}" possui ${qtdAtribuidas} vistoria(s) vinculada(s). Deseja excluí-lo mesmo assim?`
        : `Deseja excluir o vistoriador "${v.nome}"?`;

    if (!window.confirm(msg)) return;

    try {
      await deleteDoc(doc(db, "vistoriadores", v.id));
      if (v.tokenAcompanhamento) {
        await deleteDoc(doc(db, "vistoriador_publico", v.tokenAcompanhamento));
      }
      if (editandoVistoriadorId === v.id) {
        setEditandoVistoriadorId(null);
        setNomeVistoriador("");
        setEnderecoVistoriador("");
        setTokenVistoriador(gerarTokenSeguro());
      }
    } catch (error) {
      console.error("Erro ao excluir vistoriador:", error);
      alert("Erro ao excluir vistoriador.");
    }
  };

  const copiarLink = async (token: string, chaveId: string) => {
    const url = montarUrlAcompanhamento(token);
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

  // Atalhos de prazo do Relatório
  const definirPeriodoUltimos7Dias = () => {
    const fim = new Date();
    const inicio = new Date();
    inicio.setDate(fim.getDate() - 6);
    setRelInicio(inicio.toISOString().split("T")[0]);
    setRelFim(fim.toISOString().split("T")[0]);
  };

  const definirPeriodoMesAtual = () => {
    const hoje = new Date();
    const inicio = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
    const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0);
    setRelInicio(inicio.toISOString().split("T")[0]);
    setRelFim(fim.toISOString().split("T")[0]);
  };

  const definirPeriodoMesPassado = () => {
    const hoje = new Date();
    const inicio = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
    const fim = new Date(hoje.getFullYear(), hoje.getMonth(), 0);
    setRelInicio(inicio.toISOString().split("T")[0]);
    setRelFim(fim.toISOString().split("T")[0]);
  };

  const dadosRelatorio = useMemo(() => {
    if (!relInicio || !relFim) {
      return {
        itens: [] as Array<{
          vistoria: Vistoria;
          calculo: ReturnType<typeof calcularValorVistoria>;
        }>,
        totalKm: 0,
        totalPedagios: 0,
        totalValor: 0,
      };
    }

    const vistoriasFiltradasRel = vistorias
      .filter((v) => {
        if (v.status !== "Concluída") return false;
        if (!v.data || v.data < relInicio || v.data > relFim) return false;
        if (
          relVistoriadorId !== "TODOS" &&
          v.vistoriadorId !== relVistoriadorId &&
          v.vistoriadorNome !== relVistoriadorId
        ) {
          return false;
        }
        return true;
      })
      .sort(ordenarVistoriasPorDataHora);

    const itens = vistoriasFiltradasRel.map((vistoria) => ({
      vistoria,
      calculo: calcularValorVistoria(
        vistoria.kmRodado,
        vistoria.pedagios,
        principiosCalculo,
        vistoria.valorTotal
      ),
    }));

    const totalKm = itens.reduce((acc, item) => acc + item.calculo.km, 0);
    const totalPedagios = itens.reduce(
      (acc, item) => acc + item.calculo.pedagios,
      0
    );
    const totalValor = itens.reduce((acc, item) => acc + item.calculo.total, 0);

    return { itens, totalKm, totalPedagios, totalValor };
  }, [vistorias, relInicio, relFim, relVistoriadorId, principiosCalculo]);

  const exportarRelatorioPDF = async () => {
    if (dadosRelatorio.itens.length === 0) return;

    setExportandoPdf(true);
    try {
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([
        import("jspdf"),
        import("jspdf-autotable"),
      ]);

      const pdf = new jsPDF({
        orientation: "landscape",
        unit: "mm",
        format: "a4",
      });

      const vistoriadorFiltroNome =
        relVistoriadorId === "TODOS"
          ? "Todos"
          : vistoriadores.find((v) => v.id === relVistoriadorId)?.nome ||
            relVistoriadorId;

      const periodoTexto = `${formatarDataVistoriaBR(
        relInicio
      )} a ${formatarDataVistoriaBR(relFim)}`;
      const geradoEmTexto = new Date().toLocaleString("pt-BR");

      const principiosTexto = temPrincipiosCalculoAtivos(principiosCalculo)
        ? `Vistoria: R$ ${principiosCalculo.custoPorVistoria}  |  KM: R$ ${principiosCalculo.custoPorKm}/km  |  Pedágio: R$ ${principiosCalculo.custoPorPedagio}/un`
        : "Valor manual informado em cada vistoria";

      // Cabeçalho
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(15);
      pdf.setTextColor(6, 95, 70);
      pdf.text("Relatório de Vistorias Concluídas", 14, 15);

      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(9.5);
      pdf.setTextColor(55, 65, 81);
      pdf.text(
        `Vistoriador: ${vistoriadorFiltroNome}   •   Período: ${periodoTexto}   •   Status: Concluída`,
        14,
        22
      );
      pdf.setFontSize(8.5);
      pdf.setTextColor(75, 85, 99);
      pdf.text(`Princípios de cálculo: ${principiosTexto}`, 14, 27);
      pdf.text(`Gerado em: ${geradoEmTexto}`, 283, 15, { align: "right" });

      const linhasTabela = dadosRelatorio.itens.map(
        ({ vistoria: v, calculo }) => [
          formatarDataVistoriaBR(v.data),
          v.hora || "-",
          v.cliente || "-",
          v.telefone || "-",
          v.solicitante || "-",
          v.vistoriadorNome || "-",
          v.endereco || "-",
          `${calculo.km.toFixed(1).replace(".", ",")} km`,
          String(calculo.pedagios),
          `R$ ${formatarMoedaVistoria(calculo.total)}`,
        ]
      );

      autoTable(pdf, {
        startY: 31,
        margin: { left: 14, right: 14 },
        head: [
          [
            "Data",
            "Hora",
            "Cliente",
            "Telefone",
            "Solicitante",
            "Vistoriador",
            "Endereço",
            "KM",
            "Pedágios",
            "Valor a Pagar",
          ],
        ],
        body: linhasTabela,
        foot: [
          [
            "TOTAL",
            "",
            `${dadosRelatorio.itens.length} vistoria(s) concluída(s)`,
            "",
            "",
            "",
            "",
            `${dadosRelatorio.totalKm.toFixed(1).replace(".", ",")} km`,
            String(dadosRelatorio.totalPedagios),
            `R$ ${formatarMoedaVistoria(dadosRelatorio.totalValor)}`,
          ],
        ],
        theme: "grid",
        styles: {
          font: "helvetica",
          fontSize: 8,
          cellPadding: 2.2,
          textColor: [31, 41, 55],
          overflow: "linebreak",
        },
        headStyles: {
          fillColor: [4, 120, 87],
          textColor: [255, 255, 255],
          fontStyle: "bold",
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252],
        },
        footStyles: {
          fillColor: [209, 250, 229],
          textColor: [6, 95, 70],
          fontStyle: "bold",
          fontSize: 8.5,
        },
        columnStyles: {
          0: { cellWidth: 20 },
          1: { cellWidth: 14 },
          2: { cellWidth: 32 },
          3: { cellWidth: 25 },
          4: { cellWidth: 24 },
          5: { cellWidth: 28 },
          6: { cellWidth: 64 },
          7: { cellWidth: 18, halign: "right" },
          8: { cellWidth: 16, halign: "center" },
          9: { cellWidth: 28, halign: "right", fontStyle: "bold" },
        },
      });

      const totalPaginas = pdf.getNumberOfPages();
      for (let i = 1; i <= totalPaginas; i++) {
        pdf.setPage(i);
        pdf.setFontSize(8);
        pdf.setTextColor(107, 114, 128);
        pdf.text(`Página ${i} de ${totalPaginas}`, 283, 204, {
          align: "right",
        });
      }

      const slugVistoriador = vistoriadorFiltroNome
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");

      pdf.save(
        `relatorio-vistorias-${slugVistoriador || "todos"}-${relInicio}-a-${relFim}.pdf`
      );
    } catch (error) {
      console.error("Erro ao gerar PDF do relatório:", error);
      alert("Erro ao gerar o PDF do relatório.");
    } finally {
      setExportandoPdf(false);
    }
  };

  const abrirAbaRelatorio = () => {
    if (!relInicio || !relFim) {
      const hoje = new Date();
      setRelInicio(
        new Date(hoje.getFullYear(), hoje.getMonth(), 1)
          .toISOString()
          .split("T")[0]
      );
      setRelFim(hoje.toISOString().split("T")[0]);
    }
    setAba("relatorio");
  };

  const abrirAbaConfiguracoes = () => {
    setFormPrincipios({
      custoPorVistoria: principiosCalculo.custoPorVistoria || "0,00",
      custoPorKm: principiosCalculo.custoPorKm || "0,00",
      custoPorPedagio: principiosCalculo.custoPorPedagio || "0,00",
    });
    setAvisoPrincipios(null);
    setAba("configuracoes");
  };

  const salvarPrincipiosCalculo = async (e: React.FormEvent) => {
    e.preventDefault();
    setSalvandoPrincipios(true);
    setAvisoPrincipios(null);

    const novo: PrincipiosCalculoVistoria = {
      custoPorVistoria: formPrincipios.custoPorVistoria.trim() || "0,00",
      custoPorKm: formPrincipios.custoPorKm.trim() || "0,00",
      custoPorPedagio: formPrincipios.custoPorPedagio.trim() || "0,00",
      atualizadoEm: new Date().toISOString(),
    };

    onPrincipiosAtualizados(novo);
    try {
      localStorage.setItem("vistorias_principios_calculo", JSON.stringify(novo));
    } catch {
      // Ignora erro de localStorage
    }

    try {
      await setDoc(
        doc(db, "configuracoes_vistorias", "principios_calculo"),
        novo,
        { merge: true }
      );
      setAvisoPrincipios({
        tipo: "sucesso",
        texto:
          "Princípios de cálculo salvos com sucesso! Os relatórios já consideram os novos valores.",
      });
    } catch (error) {
      console.warn("Erro ao salvar configuracoes_vistorias no Firestore:", error);
      setAvisoPrincipios({
        tipo: "alerta",
        texto:
          "Valores aplicados neste navegador. Para sincronizar em todos os dispositivos, libere a coleção 'configuracoes_vistorias' nas regras do Firestore.",
      });
    } finally {
      setSalvandoPrincipios(false);
    }
  };

  if (!aberto) return null;

  const linkFormularioVistoriador = montarUrlAcompanhamento(tokenVistoriador);
  const hojeIso = new Date().toISOString().split("T")[0];

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-3 sm:p-4 z-[70] text-sm">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-6xl h-[90vh] flex flex-col overflow-hidden">
        {/* CABEÇALHO DO MODAL */}
        <div className="bg-teal-50/70 border-b border-teal-200 px-5 py-3 flex flex-wrap justify-between items-center gap-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <h2 className="font-bold text-teal-900 text-base sm:text-lg flex items-center gap-1.5">
              🔍 Controle de Vistorias
            </h2>
            <span className="bg-white border border-teal-200 text-teal-800 px-2 py-0.5 rounded-full text-[11px] font-bold">
              {vistorias.length} {vistorias.length === 1 ? "registro" : "registros"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAba("lista")}
              className={`px-2.5 py-1.5 rounded text-xs font-bold border transition ${
                aba === "lista"
                  ? "bg-teal-700 text-white border-teal-700 shadow-sm"
                  : "bg-white text-teal-900 border-teal-300 hover:bg-teal-100"
              }`}
            >
              📋 Vistorias
            </button>

            <button
              type="button"
              onClick={abrirAbaVistoriadores}
              className={`px-2.5 py-1.5 rounded text-xs font-bold border transition ${
                aba === "vistoriadores"
                  ? "bg-indigo-700 text-white border-indigo-700 shadow-sm"
                  : "bg-indigo-50 text-indigo-800 border-indigo-300 hover:bg-indigo-100"
              }`}
            >
              👷 + Novo Vistoriador
            </button>

            <button
              type="button"
              onClick={abrirNovaVistoria}
              className={`px-2.5 py-1.5 rounded text-xs font-bold border transition ${
                aba === "nova_vistoria"
                  ? "bg-blue-700 text-white border-blue-700 shadow-sm"
                  : "bg-blue-50 text-blue-800 border-blue-300 hover:bg-blue-100"
              }`}
            >
              + Nova Vistoria
            </button>

            <button
              type="button"
              onClick={abrirAbaRelatorio}
              className={`px-2.5 py-1.5 rounded text-xs font-bold border transition ${
                aba === "relatorio"
                  ? "bg-emerald-700 text-white border-emerald-700 shadow-sm"
                  : "bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100"
              }`}
            >
              📊 Relatório
            </button>

            <button
              type="button"
              onClick={abrirAbaConfiguracoes}
              title="Princípios de cálculo do relatório"
              aria-label="Configurar princípios de cálculo"
              className={`p-1.5 rounded border transition flex items-center justify-center ${
                aba === "configuracoes"
                  ? "bg-slate-800 text-white border-slate-800 shadow-sm"
                  : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
              }`}
            >
              <IconeEngrenagem />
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

        {/* CONTEÚDO DAS ABAS */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 flex flex-col gap-4">
          {erroPermissao && (
            <div className="bg-amber-50 border border-amber-300 text-amber-900 px-3 py-2 rounded text-xs font-semibold shrink-0">
              ⚠️ {erroPermissao}
            </div>
          )}
          {/* ABA 1: TELA PRINCIPAL DE VISTORIAS */}
          {aba === "lista" && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 bg-gray-50 border border-gray-200 rounded p-2.5 shrink-0">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <div className="flex items-center gap-1.5">
                    <label className="font-bold text-gray-700">
                      Filtrar Vistoriador:
                    </label>
                    <select
                      value={filtroVistoriador}
                      onChange={(e) => setFiltroVistoriador(e.target.value)}
                      className="border border-gray-300 rounded px-2 py-1 bg-white text-black font-semibold"
                    >
                      <option value="TODOS">
                        Todos ({vistorias.length})
                      </option>
                      {nomesVistoriadoresFiltro.map((nome) => (
                        <option key={nome} value={nome}>
                          {nome}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label className="font-bold text-gray-700">Status:</label>
                    <select
                      value={filtroStatus}
                      onChange={(e) => setFiltroStatus(e.target.value)}
                      className="border border-gray-300 rounded px-2 py-1 bg-white text-black font-semibold"
                    >
                      <option value="TODOS">Todos</option>
                      {STATUS_VISTORIA.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <span className="text-[11px] text-gray-500 font-medium">
                  Exibindo {vistoriasFiltradas.length} vistoria(s)
                </span>
              </div>

              <div className="overflow-x-auto flex-1 border border-teal-200 rounded shadow-sm">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-teal-100/80 text-teal-950 sticky top-0 shadow-sm">
                    <tr>
                      <th className="p-2.5 border-b whitespace-nowrap">Data</th>
                      <th className="p-2.5 border-b whitespace-nowrap">Hora</th>
                      <th className="p-2.5 border-b whitespace-nowrap">Status</th>
                      <th className="p-2.5 border-b">Cliente</th>
                      <th className="p-2.5 border-b">Vistoriador</th>
                      <th className="p-2.5 border-b">Endereço</th>
                      <th className="p-2.5 border-b text-right whitespace-nowrap">
                        Ações
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white">
                    {vistoriasFiltradas.map((vistoria) => {
                      const atrasada =
                        vistoria.status === "Agendada" &&
                        Boolean(vistoria.data) &&
                        vistoria.data < hojeIso;

                      return (
                        <tr
                          key={vistoria.id}
                          className="border-b hover:bg-gray-50 transition text-gray-800"
                        >
                          <td
                            className={`p-2.5 font-bold whitespace-nowrap ${
                              atrasada ? "text-red-600" : "text-teal-800"
                            }`}
                          >
                            {formatarDataVistoriaBR(vistoria.data)}
                            {atrasada && (
                              <span className="ml-1 text-[9px] bg-red-100 text-red-800 px-1 py-0.5 rounded">
                                Atrasada
                              </span>
                            )}
                          </td>
                          <td className="p-2.5 font-semibold whitespace-nowrap text-gray-700">
                            {vistoria.hora || "-"}
                          </td>
                          <td className="p-2.5 whitespace-nowrap">
                            <select
                              value={vistoria.status}
                              onChange={(e) =>
                                alterarStatusRapido(
                                  vistoria,
                                  e.target.value as StatusVistoria
                                )
                              }
                              className={`border rounded px-2 py-0.5 text-[11px] font-bold cursor-pointer ${getStatusVistoriaClasses(
                                vistoria.status
                              )}`}
                            >
                              {STATUS_VISTORIA.map((st) => (
                                <option
                                  key={st}
                                  value={st}
                                  className="bg-white text-black"
                                >
                                  {st}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td
                            className="p-2.5 font-bold text-gray-900 max-w-[200px]"
                            title={vistoria.cliente}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="truncate">{vistoria.cliente}</span>
                              {vistoria.osId && (
                                <span
                                  title={`Vinculada à OS #${vistoria.osNumero || "-"} (${vistoria.osCliente || ""})`}
                                  className="bg-blue-100 text-blue-800 border border-blue-200 px-1.5 py-0.5 rounded text-[10px] font-bold whitespace-nowrap shrink-0"
                                >
                                  OS #{vistoria.osNumero || "-"}
                                </span>
                              )}
                            </div>
                          </td>
                          <td
                            className="p-2.5 font-semibold text-indigo-800 max-w-[160px] truncate"
                            title={vistoria.vistoriadorNome}
                          >
                            {vistoria.vistoriadorNome || "-"}
                          </td>
                          <td
                            className="p-2.5 text-gray-700 max-w-[260px] truncate"
                            title={vistoria.endereco}
                          >
                            {vistoria.endereco}
                          </td>
                          <td className="p-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {(() => {
                                const qtdArq =
                                  getAnexosDaVistoria(vistoria).length;
                                return (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setArquivosAdminFila([]);
                                      setVistoriaAnexosModal(vistoria);
                                    }}
                                    title="Arquivos anexados da vistoria"
                                    className={`px-2 py-1 rounded text-[11px] font-bold border transition ${
                                      qtdArq > 0
                                        ? "bg-teal-50 hover:bg-teal-100 text-teal-800 border-teal-300"
                                        : "bg-gray-50 hover:bg-gray-100 text-gray-700 border-gray-200"
                                    }`}
                                  >
                                    📎{qtdArq > 0 ? ` ${qtdArq}` : ""}
                                  </button>
                                );
                              })()}
                              <button
                                type="button"
                                onClick={() => abrirEdicaoVistoria(vistoria)}
                                title="Ver detalhes / Editar vistoria"
                                className="bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 px-2 py-1 rounded text-[11px] font-bold"
                              >
                                ✏️ Editar
                              </button>
                              <button
                                type="button"
                                onClick={() => excluirVistoria(vistoria)}
                                title="Excluir vistoria"
                                className="bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 px-2 py-1 rounded text-[11px] font-bold"
                              >
                                🗑️
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}

                    {vistoriasFiltradas.length === 0 && (
                      <tr>
                        <td
                          colSpan={7}
                          className="p-10 text-center text-gray-500 italic"
                        >
                          Nenhuma vistoria encontrada para os filtros selecionados.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* ABA 2: NOVA VISTORIA / EDITAR VISTORIA */}
          {aba === "nova_vistoria" && (
            <form
              onSubmit={salvarVistoria}
              className="bg-gray-50 border border-gray-200 rounded-lg p-4 sm:p-5 space-y-4 max-w-4xl w-full mx-auto"
            >
              <div className="flex items-center justify-between border-b pb-2">
                <h3 className="font-bold text-gray-800 text-base">
                  {editandoVistoriaId
                    ? "✏️ Editar Vistoria"
                    : "➕ Cadastrar Nova Vistoria"}
                </h3>
                <button
                  type="button"
                  onClick={() => setAba("lista")}
                  className="text-xs text-gray-600 hover:text-gray-900 font-bold underline"
                >
                  ← Voltar para lista
                </button>
              </div>

              {vistoriadoresOrdenados.length === 0 && (
                <div className="bg-amber-50 border border-amber-300 text-amber-900 p-3 rounded text-xs flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Você ainda não cadastrou nenhum vistoriador. Cadastre o
                    vistoriador primeiro para poder selecioná-lo e calcular a
                    distância automaticamente.
                  </span>
                  <button
                    type="button"
                    onClick={abrirAbaVistoriadores}
                    className="bg-indigo-600 text-white px-3 py-1 rounded font-bold hover:bg-indigo-700"
                  >
                    + Cadastrar Vistoriador
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">
                    Data da Vistoria *
                  </label>
                  <input
                    type="date"
                    required
                    value={formVistoria.data}
                    onChange={(e) =>
                      setFormVistoria({ ...formVistoria, data: e.target.value })
                    }
                    className="w-full border border-gray-300 rounded p-2 bg-white text-black"
                  />
                </div>

                <div>
                  <label className="block font-bold text-gray-700 mb-1">
                    Hora da Vistoria *
                  </label>
                  <input
                    type="time"
                    required
                    value={formVistoria.hora}
                    onChange={(e) =>
                      setFormVistoria({ ...formVistoria, hora: e.target.value })
                    }
                    className="w-full border border-gray-300 rounded p-2 bg-white text-black"
                  />
                </div>

                <div>
                  <label className="block font-bold text-gray-700 mb-1">
                    Status da Vistoria *
                  </label>
                  <select
                    value={formVistoria.status}
                    onChange={(e) =>
                      setFormVistoria({
                        ...formVistoria,
                        status: e.target.value as StatusVistoria,
                      })
                    }
                    className="w-full border border-gray-300 rounded p-2 bg-white text-black font-semibold"
                  >
                    {STATUS_VISTORIA.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-gray-700 mb-1">
                    Nome do Cliente *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Nome completo do cliente"
                    value={formVistoria.cliente}
                    onChange={(e) =>
                      setFormVistoria({
                        ...formVistoria,
                        cliente: e.target.value,
                      })
                    }
                    className="w-full border border-gray-300 rounded p-2 bg-white text-black"
                  />
                </div>

                <div>
                  <label className="block font-bold text-gray-700 mb-1">
                    Telefone
                  </label>
                  <input
                    type="tel"
                    placeholder="(00) 00000-0000"
                    value={formVistoria.telefone}
                    onChange={(e) =>
                      setFormVistoria({
                        ...formVistoria,
                        telefone: e.target.value,
                      })
                    }
                    className="w-full border border-gray-300 rounded p-2 bg-white text-black"
                  />
                </div>

                <div>
                  <label className="block font-bold text-gray-700 mb-1">
                    Solicitante da Vistoria
                  </label>
                  <input
                    type="text"
                    placeholder="Quem solicitou a vistoria"
                    value={formVistoria.solicitante}
                    onChange={(e) =>
                      setFormVistoria({
                        ...formVistoria,
                        solicitante: e.target.value,
                      })
                    }
                    className="w-full border border-gray-300 rounded p-2 bg-white text-black"
                  />
                </div>

                <div className="md:col-span-3">
                  <label className="block font-bold text-gray-700 mb-1">
                    Vistoriador *
                  </label>
                  <select
                    required
                    value={formVistoria.vistoriadorId}
                    onChange={(e) =>
                      setFormVistoria({
                        ...formVistoria,
                        vistoriadorId: e.target.value,
                      })
                    }
                    className="w-full border border-gray-300 rounded p-2 bg-white text-black font-semibold"
                  >
                    <option value="">Selecione um vistoriador...</option>
                    {vistoriadoresOrdenados.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.nome} — Base: {v.endereco}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-3">
                  <label className="block font-bold text-gray-700 mb-1">
                    Endereço do Cliente *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: Rua Exemplo, 123, Bairro, Cidade - UF"
                    value={formVistoria.endereco}
                    onChange={(e) =>
                      setFormVistoria({
                        ...formVistoria,
                        endereco: e.target.value,
                      })
                    }
                    className="w-full border border-gray-300 rounded p-2 bg-white text-black"
                  />
                </div>

                <div className="md:col-span-3">
                  <label className="block font-bold text-gray-700 mb-1">
                    KM Rodado (casa do vistoriador até o cliente — trajeto mais
                    perto)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Calculado automaticamente (km)"
                      value={formVistoria.kmRodado}
                      onChange={(e) => {
                        const novoKm = e.target.value;
                        setFormVistoria((prev) => {
                          const proximo = { ...prev, kmRodado: novoKm };
                          if (temPrincipiosCalculoAtivos(principiosCalculo)) {
                            const calc = calcularValorVistoria(
                              novoKm,
                              prev.pedagios,
                              principiosCalculo
                            );
                            proximo.valorTotal = formatarMoedaVistoria(
                              calc.total
                            );
                          }
                          return proximo;
                        });
                      }}
                      className="w-full border border-gray-300 rounded p-2 bg-white text-black font-bold"
                    />
                    <button
                      type="button"
                      disabled={
                        calculandoKm ||
                        !vistoriadorSelecionadoForm?.endereco ||
                        !formVistoria.endereco.trim()
                      }
                      onClick={() =>
                        vistoriadorSelecionadoForm &&
                        calcularDistanciaAutomatica(
                          vistoriadorSelecionadoForm.endereco,
                          formVistoria.endereco,
                          true
                        )
                      }
                      className="bg-teal-600 hover:bg-teal-700 disabled:bg-gray-300 text-white font-bold px-3 py-2 rounded whitespace-nowrap transition"
                    >
                      {calculandoKm ? "Calculando..." : "↻ Calcular KM"}
                    </button>
                  </div>
                  {statusCalculoKm && (
                    <p className="text-[11px] text-teal-700 font-semibold mt-1">
                      ✓ {statusCalculoKm}
                    </p>
                  )}
                  {rotaResolvidaInfo && (
                    <p className="text-[10px] text-gray-500 mt-0.5 truncate" title={rotaResolvidaInfo}>
                      {rotaResolvidaInfo}
                    </p>
                  )}
                  {erroCalculoKm && (
                    <p className="text-[11px] text-amber-700 font-semibold mt-1">
                      ⚠ {erroCalculoKm}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block font-bold text-gray-700 mb-1">
                    Qtd. de Pedágios
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    placeholder="0"
                    value={formVistoria.pedagios}
                    onChange={(e) => {
                      const novosPedagios = e.target.value;
                      setFormVistoria((prev) => {
                        const proximo = { ...prev, pedagios: novosPedagios };
                        if (temPrincipiosCalculoAtivos(principiosCalculo)) {
                          const calc = calcularValorVistoria(
                            prev.kmRodado,
                            novosPedagios,
                            principiosCalculo
                          );
                          proximo.valorTotal = formatarMoedaVistoria(calc.total);
                        }
                        return proximo;
                      });
                    }}
                    className="w-full border border-gray-300 rounded p-2 bg-white text-black font-bold"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block font-bold text-gray-700 mb-1">
                    Valor Total a Pagar (R$)
                  </label>
                  <input
                    type="text"
                    placeholder="0,00"
                    value={formVistoria.valorTotal}
                    onChange={(e) =>
                      setFormVistoria({
                        ...formVistoria,
                        valorTotal: mascaraMoedaVistoria(e.target.value),
                      })
                    }
                    className="w-full border border-gray-300 rounded p-2 bg-emerald-50 text-black font-bold"
                  />
                  {temPrincipiosCalculoAtivos(principiosCalculo) && (() => {
                    const previewForm = calcularValorVistoria(
                      formVistoria.kmRodado,
                      formVistoria.pedagios,
                      principiosCalculo
                    );
                    return (
                      <p className="text-[11px] text-emerald-800 mt-1">
                        Pela engrenagem: R${" "}
                        {formatarMoedaVistoria(previewForm.valorBaseVistoria)} +
                        ({previewForm.km.toFixed(1).replace(".", ",")} km × R${" "}
                        {principiosCalculo.custoPorKm}) + (
                        {previewForm.pedagios} pedágio(s) × R${" "}
                        {principiosCalculo.custoPorPedagio}) ={" "}
                        <strong>
                          R$ {formatarMoedaVistoria(previewForm.total)}
                        </strong>
                      </p>
                    );
                  })()}
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t pt-3">
                <button
                  type="button"
                  onClick={() => setAba("lista")}
                  className="px-4 py-2 border border-gray-300 rounded bg-white text-gray-700 font-bold text-xs hover:bg-gray-100"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvandoVistoria}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-400 text-white font-bold rounded text-xs transition"
                >
                  {salvandoVistoria
                    ? "Salvando..."
                    : editandoVistoriaId
                    ? "Salvar Alterações"
                    : "Salvar Vistoria"}
                </button>
              </div>
            </form>
          )}

          {/* ABA 3: NOVO VISTORIADOR E LISTA DE VISTORIADORES */}
          {aba === "vistoriadores" && (
            <div className="space-y-4">
              <form
                onSubmit={salvarVistoriador}
                className="bg-indigo-50/60 border border-indigo-200 rounded-lg p-4 space-y-3"
              >
                <div className="flex items-center justify-between border-b border-indigo-200 pb-2">
                  <h3 className="font-bold text-indigo-900 text-sm">
                    {editandoVistoriadorId
                      ? "✏️ Editar Vistoriador"
                      : "👷 Novo Vistoriador"}
                  </h3>
                  {editandoVistoriadorId && (
                    <button
                      type="button"
                      onClick={abrirAbaVistoriadores}
                      className="text-xs text-indigo-700 font-bold underline"
                    >
                      + Cadastrar outro vistoriador
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">
                      Nome do Vistoriador *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Nome completo"
                      value={nomeVistoriador}
                      onChange={(e) => setNomeVistoriador(e.target.value)}
                      className="w-full border border-gray-300 rounded p-2 bg-white text-black"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-gray-700 mb-1">
                      Endereço (Casa / Base de partida) *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Ex: Rua da Base, 100, Bairro, Cidade - UF"
                      value={enderecoVistoriador}
                      onChange={(e) => setEnderecoVistoriador(e.target.value)}
                      className="w-full border border-gray-300 rounded p-2 bg-white text-black"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <label className="block font-bold text-gray-700 mb-1">
                      Link de Acompanhamento (para enviar ao vistoriador)
                    </label>
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={linkFormularioVistoriador}
                        className="w-full border border-indigo-200 rounded p-2 bg-white text-indigo-900 font-mono text-[11px]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          copiarLink(tokenVistoriador, "form-vistoriador")
                        }
                        className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-3 py-2 rounded whitespace-nowrap transition"
                      >
                        {linkCopiadoId === "form-vistoriador"
                          ? "✓ Copiado!"
                          : "📋 Copiar Link"}
                      </button>
                      <a
                        href={linkFormularioVistoriador}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="bg-white border border-indigo-300 hover:bg-indigo-100 text-indigo-800 font-bold px-3 py-2 rounded whitespace-nowrap transition"
                      >
                        Abrir ↗
                      </a>
                    </div>
                    <p className="text-[11px] text-gray-500 mt-1">
                      Ao clicar neste link, o vistoriador visualiza todas as
                      vistorias atribuídas a ele com endereço, horário e dados do
                      cliente.
                    </p>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setAba("lista")}
                    className="px-3 py-1.5 border border-gray-300 rounded bg-white text-gray-700 font-bold text-xs hover:bg-gray-100"
                  >
                    Voltar
                  </button>
                  <button
                    type="submit"
                    disabled={salvandoVistoriador}
                    className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-400 text-white font-bold rounded text-xs transition"
                  >
                    {salvandoVistoriador
                      ? "Salvando..."
                      : editandoVistoriadorId
                      ? "Salvar Vistoriador"
                      : "Adicionar Vistoriador"}
                  </button>
                </div>
              </form>

              <div className="border border-gray-200 rounded shadow-sm overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-gray-100 text-gray-800">
                    <tr>
                      <th className="p-2.5 border-b">Nome</th>
                      <th className="p-2.5 border-b">Endereço Base</th>
                      <th className="p-2.5 border-b">Link de Acompanhamento</th>
                      <th className="p-2.5 border-b text-center">Vistorias</th>
                      <th className="p-2.5 border-b text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white">
                    {vistoriadoresOrdenados.map((v) => {
                      const qtd = vistorias.filter(
                        (item) => item.vistoriadorId === v.id
                      ).length;
                      const url = montarUrlAcompanhamento(
                        v.tokenAcompanhamento
                      );

                      return (
                        <tr
                          key={v.id}
                          className="border-b hover:bg-gray-50 text-gray-800"
                        >
                          <td className="p-2.5 font-bold text-gray-900">
                            {v.nome}
                          </td>
                          <td
                            className="p-2.5 text-gray-700 max-w-[260px] truncate"
                            title={v.endereco}
                          >
                            {v.endereco}
                          </td>
                          <td className="p-2.5">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  copiarLink(v.tokenAcompanhamento, v.id)
                                }
                                className="bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 px-2 py-1 rounded text-[11px] font-bold whitespace-nowrap"
                              >
                                {linkCopiadoId === v.id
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
                          <td className="p-2.5 text-center font-bold text-teal-800">
                            {qtd}
                          </td>
                          <td className="p-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex gap-1">
                              <button
                                type="button"
                                onClick={() => editarVistoriador(v)}
                                className="bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 px-2 py-1 rounded text-[11px] font-bold"
                              >
                                ✏️ Editar
                              </button>
                              <button
                                type="button"
                                onClick={() => excluirVistoriador(v)}
                                className="bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 px-2 py-1 rounded text-[11px] font-bold"
                              >
                                🗑️
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}

                    {vistoriadoresOrdenados.length === 0 && (
                      <tr>
                        <td
                          colSpan={5}
                          className="p-8 text-center text-gray-500 italic"
                        >
                          Nenhum vistoriador cadastrado ainda.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ABA 4: RELATÓRIO DE VISTORIAS CONCLUÍDAS */}
          {aba === "relatorio" && (
            <div className="flex-1 flex flex-col gap-3">
              <div className="bg-emerald-50/60 border border-emerald-200 rounded p-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="bg-emerald-700 text-white px-2.5 py-1 rounded font-bold">
                    Status: Concluída
                  </span>

                  <div className="flex items-center gap-1">
                    <label className="font-bold text-gray-700">
                      Vistoriador:
                    </label>
                    <select
                      value={relVistoriadorId}
                      onChange={(e) => setRelVistoriadorId(e.target.value)}
                      className="border border-gray-300 rounded px-2 py-1 bg-white text-black font-semibold"
                    >
                      <option value="TODOS">Todos</option>
                      {vistoriadoresOrdenados.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.nome}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-1 bg-white border border-gray-300 rounded px-2 py-1">
                    <label className="font-bold text-gray-700">Início:</label>
                    <input
                      type="date"
                      value={relInicio}
                      onChange={(e) => setRelInicio(e.target.value)}
                      className="text-black text-xs outline-none"
                    />
                    <label className="font-bold text-gray-700 ml-2">Fim:</label>
                    <input
                      type="date"
                      value={relFim}
                      onChange={(e) => setRelFim(e.target.value)}
                      className="text-black text-xs outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={definirPeriodoUltimos7Dias}
                    className="bg-blue-50 text-blue-700 border border-blue-200 px-2.5 py-1 rounded font-bold hover:bg-blue-100"
                  >
                    Últimos 7 dias
                  </button>
                  <button
                    type="button"
                    onClick={definirPeriodoMesAtual}
                    className="bg-teal-50 text-teal-700 border border-teal-200 px-2.5 py-1 rounded font-bold hover:bg-teal-100"
                  >
                    Mês Atual
                  </button>
                  <button
                    type="button"
                    onClick={definirPeriodoMesPassado}
                    className="bg-purple-50 text-purple-700 border border-purple-200 px-2.5 py-1 rounded font-bold hover:bg-purple-100"
                  >
                    Mês Passado
                  </button>
                  <button
                    type="button"
                    onClick={exportarRelatorioPDF}
                    disabled={dadosRelatorio.itens.length === 0 || exportandoPdf}
                    className="bg-red-600 hover:bg-red-700 disabled:bg-gray-300 text-white px-3 py-1 rounded font-bold transition"
                  >
                    {exportandoPdf ? "Gerando PDF..." : "📄 Exportar PDF"}
                  </button>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
                <div className="flex flex-wrap items-center gap-2 text-slate-700">
                  <strong className="text-slate-900">
                    Princípios de Cálculo:
                  </strong>
                  {temPrincipiosCalculoAtivos(principiosCalculo) ? (
                    <>
                      <span className="bg-white border border-slate-200 px-2 py-0.5 rounded font-semibold">
                        Vistoria: R$ {principiosCalculo.custoPorVistoria}
                      </span>
                      <span className="bg-white border border-slate-200 px-2 py-0.5 rounded font-semibold">
                        KM: R$ {principiosCalculo.custoPorKm}/km
                      </span>
                      <span className="bg-white border border-slate-200 px-2 py-0.5 rounded font-semibold">
                        Pedágio: R$ {principiosCalculo.custoPorPedagio}/un
                      </span>
                    </>
                  ) : (
                    <span className="text-slate-500 italic">
                      Não configurado (usando o valor manual salvo em cada
                      vistoria).
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={abrirAbaConfiguracoes}
                  className="bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 px-2.5 py-1 rounded font-bold flex items-center gap-1 transition"
                >
                  <IconeEngrenagem />
                  <span>Editar Princípios</span>
                </button>
              </div>

              <div className="overflow-x-auto flex-1 border border-emerald-300 rounded shadow-sm">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-emerald-100 text-emerald-900 sticky top-0 shadow-sm">
                    <tr>
                      <th className="p-2 border-b">Data</th>
                      <th className="p-2 border-b">Hora</th>
                      <th className="p-2 border-b">Cliente</th>
                      <th className="p-2 border-b">Telefone</th>
                      <th className="p-2 border-b">Solicitante</th>
                      <th className="p-2 border-b">Vistoriador</th>
                      <th className="p-2 border-b">Endereço</th>
                      <th className="p-2 border-b text-right">KM Rodado</th>
                      <th className="p-2 border-b text-center">Pedágios</th>
                      <th className="p-2 border-b text-right">
                        Valor a Pagar (R$)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white">
                    {dadosRelatorio.itens.map(({ vistoria: v, calculo }) => {
                      const detalheFormula = calculo.usandoPrincipios
                        ? `Vistoria: R$ ${formatarMoedaVistoria(
                            calculo.valorBaseVistoria
                          )} + KM: R$ ${formatarMoedaVistoria(
                            calculo.valorKm
                          )} + Pedágios: R$ ${formatarMoedaVistoria(
                            calculo.valorPedagio
                          )}`
                        : "Valor manual informado na vistoria";

                      return (
                        <tr
                          key={v.id}
                          className="border-b hover:bg-gray-50 text-gray-800"
                        >
                          <td className="p-2 font-bold whitespace-nowrap">
                            {formatarDataVistoriaBR(v.data)}
                          </td>
                          <td className="p-2 whitespace-nowrap">
                            {v.hora || "-"}
                          </td>
                          <td className="p-2 font-bold">{v.cliente}</td>
                          <td className="p-2 whitespace-nowrap">
                            {v.telefone || "-"}
                          </td>
                          <td className="p-2">{v.solicitante || "-"}</td>
                          <td className="p-2 font-semibold text-indigo-800">
                            {v.vistoriadorNome || "-"}
                          </td>
                          <td
                            className="p-2 max-w-[200px] truncate"
                            title={v.endereco}
                          >
                            {v.endereco}
                          </td>
                          <td className="p-2 text-right font-semibold whitespace-nowrap">
                            {calculo.km.toFixed(1).replace(".", ",")} km
                          </td>
                          <td className="p-2 text-center font-semibold whitespace-nowrap">
                            {calculo.pedagios}
                          </td>
                          <td
                            className="p-2 text-right font-bold text-emerald-800 whitespace-nowrap"
                            title={detalheFormula}
                          >
                            <div>R$ {formatarMoedaVistoria(calculo.total)}</div>
                            {calculo.usandoPrincipios && (
                              <div className="text-[10px] font-normal text-gray-500">
                                {formatarMoedaVistoria(calculo.valorBaseVistoria)}{" "}
                                + {formatarMoedaVistoria(calculo.valorKm)} +{" "}
                                {formatarMoedaVistoria(calculo.valorPedagio)}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}

                    {dadosRelatorio.itens.length === 0 && (
                      <tr>
                        <td
                          colSpan={10}
                          className="p-10 text-center text-gray-500 italic"
                        >
                          Nenhuma vistoria concluída encontrada para o período e
                          vistoriador selecionados.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="bg-gray-100 p-3.5 rounded border border-gray-300 flex flex-wrap justify-between items-center gap-2 text-sm font-bold shrink-0">
                <span className="text-gray-800 bg-white px-3 py-1 rounded border border-gray-200">
                  Vistorias Concluídas: {dadosRelatorio.itens.length}
                </span>
                <span className="text-teal-800 bg-teal-50 px-3 py-1 rounded border border-teal-200">
                  Total KM Rodado:{" "}
                  {dadosRelatorio.totalKm.toFixed(1).replace(".", ",")} km
                </span>
                <span className="text-amber-900 bg-amber-50 px-3 py-1 rounded border border-amber-200">
                  Total Pedágios: {dadosRelatorio.totalPedagios}
                </span>
                <span className="text-emerald-800 bg-emerald-50 px-4 py-1.5 rounded border border-emerald-300 text-base">
                  Valor Total a Pagar: R${" "}
                  {formatarMoedaVistoria(dadosRelatorio.totalValor)}
                </span>
              </div>
            </div>
          )}

          {/* ABA 5: PRINCÍPIOS DE CÁLCULO (ENGRENAGEM) */}
          {aba === "configuracoes" && (() => {
            const simulacao = calcularValorVistoria(
              simKm,
              simPedagios,
              formPrincipios
            );
            const custoBaseNum = parseMonetarioVistoria(
              formPrincipios.custoPorVistoria
            );
            const custoKmNum = parseMonetarioVistoria(
              formPrincipios.custoPorKm
            );
            const custoPedagioNum = parseMonetarioVistoria(
              formPrincipios.custoPorPedagio
            );

            return (
              <form
                onSubmit={salvarPrincipiosCalculo}
                className="bg-slate-50 border border-slate-200 rounded-lg p-4 sm:p-5 space-y-5 max-w-3xl w-full mx-auto"
              >
                <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="p-1.5 rounded bg-slate-800 text-white">
                      <IconeEngrenagem />
                    </span>
                    <div>
                      <h3 className="font-bold text-slate-900 text-base">
                        Princípios de Cálculo do Relatório
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Defina os valores base utilizados para calcular o total a
                        pagar ao vistoriador no relatório.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAba("lista")}
                    className="text-xs text-slate-600 hover:text-slate-900 font-bold underline"
                  >
                    ← Voltar
                  </button>
                </div>

                {avisoPrincipios && (
                  <div
                    className={`px-3 py-2 rounded border text-xs font-semibold ${
                      avisoPrincipios.tipo === "sucesso"
                        ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                        : "bg-amber-50 border-amber-300 text-amber-900"
                    }`}
                  >
                    {avisoPrincipios.tipo === "sucesso" ? "✓ " : "⚠️ "}
                    {avisoPrincipios.texto}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-sm">
                    <label className="block font-bold text-slate-800 mb-1">
                      Custo por Vistoria (R$)
                    </label>
                    <input
                      type="text"
                      placeholder="150,00"
                      value={formPrincipios.custoPorVistoria}
                      onChange={(e) =>
                        setFormPrincipios({
                          ...formPrincipios,
                          custoPorVistoria: mascaraMoedaVistoria(e.target.value),
                        })
                      }
                      className="w-full border border-slate-300 rounded p-2 text-sm font-bold text-black bg-slate-50 focus:bg-white"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Valor fixo pago por cada vistoria concluída.
                    </p>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-sm">
                    <label className="block font-bold text-slate-800 mb-1">
                      Custo por Distância (R$ / KM)
                    </label>
                    <input
                      type="text"
                      placeholder="2,00"
                      value={formPrincipios.custoPorKm}
                      onChange={(e) =>
                        setFormPrincipios({
                          ...formPrincipios,
                          custoPorKm: mascaraMoedaVistoria(e.target.value),
                        })
                      }
                      className="w-full border border-slate-300 rounded p-2 text-sm font-bold text-black bg-slate-50 focus:bg-white"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Multiplicado pelo KM rodado da vistoria.
                    </p>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-sm">
                    <label className="block font-bold text-slate-800 mb-1">
                      Custo por Pedágio (R$)
                    </label>
                    <input
                      type="text"
                      placeholder="5,00"
                      value={formPrincipios.custoPorPedagio}
                      onChange={(e) =>
                        setFormPrincipios({
                          ...formPrincipios,
                          custoPorPedagio: mascaraMoedaVistoria(e.target.value),
                        })
                      }
                      className="w-full border border-slate-300 rounded p-2 text-sm font-bold text-black bg-slate-50 focus:bg-white"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Multiplicado pela quantidade de pedágios da vistoria.
                    </p>
                  </div>
                </div>

                {/* Simulação em tempo real */}
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-bold text-emerald-900">
                      🧮 Simulação do Cálculo no Relatório
                    </h4>
                    <div className="flex items-center gap-2">
                      <label className="font-semibold text-emerald-900">
                        KM:
                      </label>
                      <input
                        type="text"
                        value={simKm}
                        onChange={(e) => setSimKm(e.target.value)}
                        className="w-16 border border-emerald-300 rounded px-2 py-0.5 bg-white text-black font-bold text-center"
                      />
                      <label className="font-semibold text-emerald-900 ml-1">
                        Pedágios:
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={simPedagios}
                        onChange={(e) => setSimPedagios(e.target.value)}
                        className="w-14 border border-emerald-300 rounded px-2 py-0.5 bg-white text-black font-bold text-center"
                      />
                    </div>
                  </div>

                  <div className="bg-white border border-emerald-200 rounded p-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-700 font-medium">
                      R$ {formatarMoedaVistoria(custoBaseNum)} + (
                      {simulacao.km.toFixed(1).replace(".", ",")} km × R${" "}
                      {formatarMoedaVistoria(custoKmNum)}) + (
                      {simulacao.pedagios} pedágio(s) × R${" "}
                      {formatarMoedaVistoria(custoPedagioNum)})
                    </span>
                    <span className="text-base font-black text-emerald-800">
                      = R$ {formatarMoedaVistoria(simulacao.total)}
                    </span>
                  </div>
                </div>

                <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
                  <button
                    type="button"
                    onClick={abrirAbaRelatorio}
                    className="px-4 py-2 border border-emerald-300 rounded bg-emerald-50 text-emerald-800 font-bold text-xs hover:bg-emerald-100"
                  >
                    📊 Ver Relatório
                  </button>
                  <button
                    type="submit"
                    disabled={salvandoPrincipios}
                    className="px-5 py-2 bg-slate-800 hover:bg-slate-900 disabled:bg-gray-400 text-white font-bold rounded text-xs transition"
                  >
                    {salvandoPrincipios
                      ? "Salvando..."
                      : "Salvar Princípios de Cálculo"}
                  </button>
                </div>
              </form>
            );
          })()}
        </div>
      </div>

      {/* POPUP: ANEXOS DA VISTORIA (ADMIN) */}
      {vistoriaAnexosModal && (() => {
        const anexosLista = getAnexosDaVistoria(vistoriaAnexosModal);

        return (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-[80]">
            <div className="bg-white rounded-lg shadow-xl w-full max-w-md max-h-[85vh] flex flex-col overflow-hidden">
              <div className="bg-teal-50 border-b border-teal-200 px-4 py-3 flex items-center justify-between">
                <div className="min-w-0">
                  <h3 className="font-bold text-teal-900 text-sm truncate">
                    📎 Arquivos da Vistoria — {vistoriaAnexosModal.cliente}
                  </h3>
                  <p className="text-[11px] text-teal-700">
                    Vistoriador: {vistoriaAnexosModal.vistoriadorNome || "-"} •{" "}
                    {formatarDataVistoriaBR(vistoriaAnexosModal.data)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (enviandoAnexoAdmin) return;
                    setVistoriaAnexosModal(null);
                    setArquivosAdminFila([]);
                  }}
                  className="text-red-500 font-bold text-xl px-1 hover:scale-110"
                >
                  &times;
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-4">
                <div className="bg-gray-50 border border-gray-200 rounded p-3 space-y-2">
                  <label className="block text-xs font-bold text-gray-700">
                    Anexar arquivos (1 ou vários):
                  </label>
                  <input
                    ref={inputAnexoAdminRef}
                    type="file"
                    multiple
                    disabled={enviandoAnexoAdmin}
                    onChange={(e) => {
                      const novos = e.target.files
                        ? Array.from(e.target.files)
                        : [];
                      if (novos.length > 0) {
                        setArquivosAdminFila((prev) => [...prev, ...novos]);
                      }
                      if (inputAnexoAdminRef.current) {
                        inputAnexoAdminRef.current.value = "";
                      }
                    }}
                    className="text-xs border p-1.5 rounded w-full text-black bg-white"
                  />

                  {arquivosAdminFila.length > 0 && (
                    <div className="bg-white border border-teal-200 rounded p-2 space-y-1 max-h-28 overflow-y-auto">
                      <p className="text-[10px] font-bold text-teal-900">
                        {arquivosAdminFila.length} arquivo(s) selecionado(s):
                      </p>
                      {arquivosAdminFila.map((arq, idx) => (
                        <div
                          key={`${arq.name}-${idx}`}
                          className="flex items-center justify-between gap-1 text-[10px] text-gray-700 bg-teal-50/60 px-1.5 py-0.5 rounded"
                        >
                          <span className="truncate">📄 {arq.name}</span>
                          <button
                            type="button"
                            disabled={enviandoAnexoAdmin}
                            onClick={() =>
                              setArquivosAdminFila((prev) =>
                                prev.filter((_, i) => i !== idx)
                              )
                            }
                            className="text-red-500 hover:text-red-700 font-bold px-1"
                          >
                            &times;
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={enviarAnexosAdmin}
                    disabled={
                      arquivosAdminFila.length === 0 || enviandoAnexoAdmin
                    }
                    className="w-full bg-teal-600 hover:bg-teal-700 disabled:bg-gray-300 text-white font-bold py-1.5 rounded text-xs transition"
                  >
                    {enviandoAnexoAdmin
                      ? progressoAnexoAdmin || "Enviando..."
                      : arquivosAdminFila.length > 1
                      ? `Confirmar e Anexar (${arquivosAdminFila.length} arquivos)`
                      : "Confirmar e Anexar"}
                  </button>
                </div>

                <div>
                  <h4 className="font-bold text-xs text-gray-700 border-b pb-1 mb-2">
                    Arquivos Salvos ({anexosLista.length})
                  </h4>
                  {anexosLista.length === 0 ? (
                    <p className="text-xs text-gray-400 italic text-center py-4">
                      Nenhum arquivo anexado ainda.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {anexosLista.map((arq) => (
                        <div
                          key={arq.id}
                          className="flex items-center justify-between gap-2 bg-gray-50 border border-gray-200 rounded p-2 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <a
                              href={arq.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-bold text-blue-600 hover:underline block truncate"
                              title={arq.nome}
                            >
                              📄 {arq.nome}
                            </a>
                            <span className="text-[10px] text-gray-400">
                              {arq.enviadoPor ? `Por: ${arq.enviadoPor} • ` : ""}
                              {arq.data
                                ? new Date(arq.data).toLocaleDateString("pt-BR")
                                : ""}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              excluirAnexoAdmin(vistoriaAnexosModal, arq)
                            }
                            disabled={excluindoAnexoAdminId === arq.id}
                            title="Excluir arquivo"
                            className="bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0"
                          >
                            {excluindoAnexoAdminId === arq.id ? "..." : "🗑️"}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
