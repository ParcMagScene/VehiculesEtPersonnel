import './AffaireImportModal.css';

import React, { useEffect, useRef, useState } from 'react';

import {
  Button,
  DateField,
  FormField,
  Input,
  ModalLayout,
  ProgressBar,
  Select,
  Spinner,
  Textarea,
} from '@/design-system';

import { STATUS_COLORS } from '../../constants/colors';
import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import {
  addToIndexedDB,
  loadFromIndexedDB,
  STORES,
  updateInIndexedDB,
} from '../../utils/indexedDB';
import logger from '../../utils/logger';
import { batchParsePDFs, extractTextFromPDF, smartParse } from '../../utils/pdfParser';
import AddressAutocomplete from '../AddressAutocomplete';
import PhoneInput from '../PhoneInput';

const AffaireImportModal = ({
  isOpen,
  onClose,
  event,
  _onEventCreated,
  onEventUpdated,
  _onRequestEditReservation,
}) => {
  const toast = useToast();
  const [step, setStep] = useState('upload'); // 'choice', 'upload', 'form', 'edit-event', 'upload-additional'
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [pdfFile, setPdfFile] = useState(null);
  const [additionalBLs, setAdditionalBLs] = useState([]);
  const [formData, setFormData] = useState({
    numeroAffaire: '',
    type: 'Prestation',
    client: '',
    interlocuteur: '',
    tel: '',
    fax: '',
    dateDebut: '',
    devis: '',
    adresseLivraison: '',
    // Adresse lue sur le BL : c'est l'adresse du client, pas forcément le lieu
    // de livraison. Elle sert seulement à répondre à la question ci-dessous.
    adresseClient: '',
    livraisonIdentiqueClient: true,
    titre: '',
    description: '',
  });
  const [_eventFormData, setEventFormData] = useState({
    titre: '',
    description: '',
    dateDebut: '',
    dateFin: '',
  });
  const [existingAffaires, setExistingAffaires] = useState([]);
  const [replaceConfirm, setReplaceConfirm] = useState(null);
  const [initialFormData, setInitialFormData] = useState(null);
  const [_hasChanges, setHasChanges] = useState(false);
  // [FIX prod 2026-07-13] Verrou d'ecrasement : une fois que l'utilisateur a
  // choisi manuellement le type dans le Select, on n'ecrase plus son choix
  // par la detection automatique du parser PDF (cf pdfParser.js
  // parseBonDePreparation L1183 : defaut 'Prestation').
  const [typeUserSet, setTypeUserSet] = useState(false);

  // ═══ Nouveaux états : aperçu PDF, détection type, batch ═══
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState(null);
  const [showPreview, setShowPreview] = useState(false);
  const [detectedDocType, setDetectedDocType] = useState(null); // { docType, docTypeLabel, confidence }
  const [_extractedText, setExtractedText] = useState('');
  const [batchMode, setBatchMode] = useState(false);
  const [batchResults, setBatchResults] = useState([]); // [{ file, docType, confidence, info, error }]
  const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0 });
  const [selectedBatchIndex, setSelectedBatchIndex] = useState(-1);

  const fileInputRef = useRef(null);
  const additionalFileInputRef = useRef(null);
  const dropZoneRef = useRef(null);

  // Cleanup preview URL on unmount
  useEffect(() => {
    return () => {
      if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    };
  }, [pdfPreviewUrl]);

  // Convertir les dates en format string
  const getDateString = (date) => {
    if (!date) return '';
    if (typeof date === 'string') return date.split('T')[0];
    if (date instanceof Date) return date.toISOString().split('T')[0];
    // Google Calendar format: { dateTime: "2026-01-29T10:00:00+01:00" } ou { date: "2026-01-29" }
    if (date.dateTime) return date.dateTime.split('T')[0];
    if (date.date) return date.date;
    return '';
  };

  // Déterminer le workflow en fonction de l'événement
  const workflow = event
    ? event.extendedProps?.numeroAffaire
      ? 'update'
      : 'import-or-create'
    : 'new';

  useEffect(() => {
    if (isOpen && event) {
      logger.log('🔄 Modal ouvert pour event:', event.id, event.summary);
      logger.log('📅 Event complet:', event);

      // Réinitialiser complètement tous les états
      setAdditionalBLs([]);
      setExistingAffaires([]);

      // Nettoyer le titre en enlevant le numéro d'affaire
      const cleanTitle = (title, numeroAffaire) => {
        if (!title || !numeroAffaire) return title || '';
        // Enlever "AF32624", "af 32624", "AF 32624", etc.
        const pattern = new RegExp(`\\s*${numeroAffaire.replace(/\s+/g, '\\s*')}\\s*`, 'gi');
        return title.replace(pattern, ' ').trim();
      };

      // Réinitialiser le formulaire avec les données de l'événement Google
      const initialFormData = {
        numeroAffaire: event.affaire || event.extendedProps?.numeroAffaire || '',
        type: 'Prestation',
        client: '',
        interlocuteur: '',
        tel: '',
        fax: '',
        dateDebut: getDateString(event.start),
        devis: '',
        adresseLivraison: '',
        adresseClient: '',
        livraisonIdentiqueClient: false,
        titre: cleanTitle(event.summary, event.affaire || event.extendedProps?.numeroAffaire),
        description: event.extendedProps?.description || event.description || '',
      };

      logger.log(
        '📝 Formulaire initialisé avec:',
        initialFormData.titre,
        '- N° affaire:',
        initialFormData.numeroAffaire,
      );

      setFormData(initialFormData);
      setInitialFormData(initialFormData); // Sauvegarder pour comparaison
      setHasChanges(false); // Reset des changements

      // Log immédiat après setFormData
      setTimeout(() => {
        logger.log('🔍 State formData après setFormData:', formData.client, formData.titre);
      }, 100);

      setEventFormData({
        titre: event.summary || '',
        description: event.extendedProps?.description || event.description || '',
        dateDebut: getDateString(event.start),
        dateFin: getDateString(event.end),
      });
      setPdfFile(null);

      // Charger les affaires de CET événement spécifique
      const loadAffaires = async () => {
        try {
          const allAffaires = await loadFromIndexedDB(STORES.affaires, []);
          logger.log(
            '📦 Toutes les affaires:',
            allAffaires.map((a) => ({ id: a.eventId, client: a.client })),
          );

          const affaires = allAffaires.filter((a) => a.eventId === event.id);
          logger.log('🎯 Affaires pour cet event:', affaires);

          setExistingAffaires(affaires);

          // Définir le step en fonction de l'existence d'affaires
          setStep(affaires.length > 0 ? 'choice' : 'upload');

          // Si une affaire existe, pré-remplir le formulaire
          if (affaires.length > 0) {
            const affaire = affaires[0];
            logger.log('✏️ Pré-remplissage avec affaire:', affaire.client);

            setFormData({
              ...initialFormData,
              numeroAffaire: affaire.numeroAffaire || '',
              type: affaire.type || 'Prestation',
              client: affaire.client || '',
              interlocuteur: affaire.interlocuteur || '',
              tel: affaire.tel || '',
              fax: affaire.fax || '',
              dateDebut: affaire.dateDebut || initialFormData.dateDebut,
              devis: affaire.devis || '',
              adresseLivraison: affaire.adresseLivraison || '',
              adresseClient: '',
              livraisonIdentiqueClient: false,
              titre: event.summary || '',
              description: affaire.description || initialFormData.description,
            });

            // Charger les BL additionnels
            if (affaire.additionalBLs) {
              setAdditionalBLs(affaire.additionalBLs);
            }
          } else {
            logger.log('ℹ️ Aucune affaire, utilisation des données Google Calendar');
          }
        } catch (error) {
          console.error('Erreur chargement affaires:', error);
        }
      };

      loadAffaires();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, event?.id]);

  // Détecter les changements dans le formulaire
  useEffect(() => {
    if (!initialFormData) {
      setHasChanges(false);
      return;
    }

    const hasChanged = JSON.stringify(formData) !== JSON.stringify(initialFormData);
    setHasChanges(hasChanged);
  }, [formData, initialFormData]);

  const _loadExistingAffaires = async () => {
    if (!event?.id) return;

    try {
      const allAffaires = await loadFromIndexedDB(STORES.affaires, []);
      const affaires = allAffaires.filter((a) => a.eventId === event.id);
      setExistingAffaires(affaires);

      // Si une affaire existe, pré-remplir le formulaire avec les données de l'affaire
      if (affaires.length > 0) {
        const affaire = affaires[0];
        setFormData((prev) => ({
          ...prev,
          numeroAffaire: affaire.numeroAffaire || '',
          type: affaire.type || 'Prestation',
          client: affaire.client || '',
          interlocuteur: affaire.interlocuteur || '',
          tel: affaire.tel || '',
          fax: affaire.fax || '',
          dateDebut: affaire.dateDebut || prev.dateDebut,
          devis: affaire.devis || '',
          adresseLivraison: affaire.adresseLivraison || '',
          adresseClient: '',
          livraisonIdentiqueClient: false,
          titre: event.summary || '',
          description: affaire.description || prev.description,
        }));

        // Charger les BL additionnels
        if (affaire.additionalBLs) {
          setAdditionalBLs(affaire.additionalBLs);
        }
      }
    } catch (error) {
      console.error('Erreur chargement affaires:', error);
    }
  };

  const handleAdditionalBLUpload = async (file) => {
    if (!file || file.type !== 'application/pdf') {
      toast.warning('Veuillez sélectionner un fichier PDF');
      return;
    }

    try {
      const reader = new FileReader();
      const pdfData = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });

      const newBL = {
        fileName: file.name,
        data: pdfData,
        uploadedAt: new Date().toISOString(),
      };

      setAdditionalBLs((prev) => [...prev, newBL]);
      setStep('form');
    } catch (error) {
      console.error('Erreur upload BL additionnel:', error);
      toast.error("Erreur lors de l'upload du BL");
    }
  };

  const handleDragEnter = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.target === dropZoneRef.current) {
      setIsDragging(false);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const _handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const files = e.dataTransfer.files;
    if (files.length > 0) {
      await handleFileSelection(files[0]);
    }
  };

  const _handleFileInput = async (e) => {
    const files = e.target.files;
    if (files.length > 0) {
      await handleFileSelection(files[0]);
    }
  };

  const handleFileSelection = async (file) => {
    if (file.type !== 'application/pdf') {
      toast.warning('Veuillez sélectionner un fichier PDF');
      return;
    }

    // Vérifier si le PDF existe déjà
    const existingPdf = existingAffaires.find((a) => a.pdfFileName === file.name);
    if (existingPdf && workflow === 'update') {
      setReplaceConfirm({ file, existing: existingPdf });
      return;
    }

    await processPDF(file);
  };

  const processPDF = async (file, forceReplace = false) => {
    setIsProcessing(true);
    setPdfFile(file);

    try {
      logger.log('🚀 Démarrage du traitement PDF:', file.name);

      // Extraire le texte du PDF
      const text = await extractTextFromPDF(file);
      logger.log('📝 Texte extrait:', text.substring(0, 200) + '...');
      setExtractedText(text);

      // Générer l'aperçu PDF
      const previewUrl = URL.createObjectURL(file);
      if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
      setPdfPreviewUrl(previewUrl);

      // Parse intelligent : détection auto du type + parseur spécialisé
      const parsed = smartParse(text, file?.name || '');
      const info = parsed.info;
      setDetectedDocType({
        docType: parsed.docType,
        docTypeLabel: parsed.docTypeLabel,
        confidence: parsed.confidence,
      });
      logger.log(
        '📊 Informations parsées (%s, confiance %d%):',
        parsed.docTypeLabel,
        parsed.confidence,
        info,
      );

      // Vérifier si ce numéro d'affaire existe déjà
      const numeroAffaire = info.numeroAffaire || '';
      if (numeroAffaire && existingAffaires.length > 0 && !forceReplace) {
        const existing = existingAffaires.find(
          (a) => a.numeroAffaire && a.numeroAffaire.toLowerCase() === numeroAffaire.toLowerCase(),
        );

        if (existing) {
          // BL existe déjà, demander confirmation
          setReplaceConfirm({
            file,
            numeroAffaire,
            existing,
            action: 'replace', // ou 'add' si l'utilisateur choisit d'ajouter
          });
          setIsProcessing(false);
          return;
        }
      }

      // Préremplir le formulaire (dateLocation est normalisé par smartParse)
      const dateValue = info.dateLocation || info.dateDevis || info.dateFacture || null;
      setFormData((prev) => ({
        ...prev,
        numeroAffaire: info.numeroAffaire || prev.numeroAffaire,
        // [FIX prod 2026-07-13] Respecter le choix utilisateur : ne jamais
        // ecraser le type si l'utilisateur l'a defini manuellement dans le
        // Select. Sans ce verrou, le parser BdP force 'Prestation' par
        // defaut et efface silencieusement le "Location" choisi.
        type: typeUserSet ? prev.type : info.type || prev.type,
        client: info.client || prev.client,
        interlocuteur: info.interlocuteur || prev.interlocuteur,
        tel: info.tel || prev.tel,
        fax: info.fax || prev.fax,
        dateDebut: dateValue || prev.dateDebut,
        devis: info.devis || prev.devis,
        // L'adresse du BL est celle du client : elle ne remplit le lieu de
        // livraison que si l'utilisateur a répondu « identique ».
        adresseLivraison: prev.livraisonIdentiqueClient
          ? info.adresseLivraison || prev.adresseLivraison
          : prev.adresseLivraison,
        adresseClient: info.adresseLivraison || prev.adresseClient,
        titre: prev.titre || info.nomAffaire || '',
        description: prev.description || `${info.client || ''} - ${info.nomAffaire || ''}`,
      }));

      logger.log('✅ Formulaire prérempli avec succès');
      setStep('form');
    } catch (error) {
      console.error('❌ Erreur traitement PDF:', error);
      toast.warning(
        `Erreur lors de l'analyse du PDF: ${error.message} Veuillez remplir le formulaire manuellement.`,
      );
      setStep('form');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleConfirmReplace = async (action = 'replace') => {
    if (replaceConfirm) {
      if (action === 'replace') {
        // Remplacer le BL existant
        await processPDF(replaceConfirm.file, true);
      } else if (action === 'add') {
        // Ajouter comme nouveau BL sans remplacer
        // On force le traitement même si le numéro existe
        await processPDF(replaceConfirm.file, true);
      }
      setReplaceConfirm(null);
    }
  };

  const handleCancelReplace = () => {
    setReplaceConfirm(null);
    setPdfFile(null);
  };

  const savePDFToStorage = async (file, eventId, affaireId) => {
    try {
      // Créer un dossier virtuel pour l'événement dans IndexedDB
      const reader = new FileReader();

      return new Promise((resolve, reject) => {
        reader.onload = async (e) => {
          try {
            const pdfData = {
              eventId,
              affaireId,
              fileName: file.name,
              data: e.target.result,
              uploadDate: new Date().toISOString(),
            };

            // Sauvegarder aussi le PDF physiquement sur le serveur
            try {
              const result = await api.uploadBL(file, affaireId);
              pdfData.serverPath = result.path;
            } catch (serverError) {
              console.warn('⚠️ Erreur sauvegarde serveur:', serverError);
            }

            // Pour l'instant, on stocke les métadonnées dans l'affaire
            // Le blob PDF sera stocké dans le navigateur via IndexedDB
            resolve(pdfData);
          } catch (error) {
            reject(error);
          }
        };

        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
    } catch (error) {
      console.error('Erreur sauvegarde PDF:', error);
      throw error;
    }
  };

  const handleSubmit = async () => {
    if (!formData.numeroAffaire || !formData.client) {
      toast.warning("Veuillez renseigner au moins le numéro d'affaire et le client");
      return;
    }

    setIsProcessing(true);

    try {
      const eventId = event?.id;

      // Sauvegarder le PDF
      let pdfData = null;
      if (pdfFile) {
        pdfData = await savePDFToStorage(pdfFile, eventId, formData.numeroAffaire);
      }

      // Sauvegarder l'affaire en base de données via l'API
      const affairePayload = {
        numero_affaire: formData.numeroAffaire,
        type: formData.type,
        client: formData.client,
        interlocuteur: formData.interlocuteur,
        tel: formData.tel,
        fax: formData.fax,
        date_debut: formData.dateDebut,
        date_fin: '', // Sera enrichi via l'événement Google
        devis: formData.devis,
        adresse_livraison: formData.adresseLivraison,
        titre: formData.titre,
        description: formData.description,
        google_event_id: eventId || '',
        event_name: event?.summary || '',
      };

      // Calculer date_fin depuis l'événement si disponible
      if (event?.end) {
        affairePayload.date_fin =
          typeof event.end === 'string'
            ? event.end.split('T')[0]
            : event.end?.date || event.end?.dateTime?.split('T')[0] || '';
      }

      try {
        await api.createOrUpdateAffaire(affairePayload);
        logger.log('✅ Affaire sauvegardée en DB:', formData.numeroAffaire);
      } catch (dbError) {
        console.error('Erreur sauvegarde affaire en DB:', dbError);
      }

      // Garder aussi dans IndexedDB pour le cache local (PDF data etc.)
      const affaire = {
        eventId,
        numeroAffaire: formData.numeroAffaire,
        type: formData.type,
        client: formData.client,
        interlocuteur: formData.interlocuteur,
        tel: formData.tel,
        fax: formData.fax,
        dateDebut: formData.dateDebut,
        devis: formData.devis,
        adresseLivraison: formData.adresseLivraison,
        pdfFileName: pdfFile?.name,
        pdfData: pdfData?.data,
        additionalBLs: additionalBLs,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      // Vérifier si l'affaire existe déjà dans IndexedDB
      const existing = existingAffaires.find((a) => a.numeroAffaire === formData.numeroAffaire);

      if (existing) {
        affaire.id = existing.id;
        await updateInIndexedDB(STORES.affaires, affaire);
      } else {
        await addToIndexedDB(STORES.affaires, affaire);
      }

      // Mettre à jour l'événement Google Calendar avec le numéro d'affaire
      if (event && formData.numeroAffaire) {
        const updatedEvent = {
          ...event,
          affaire: formData.numeroAffaire,
          extendedProps: {
            ...event.extendedProps,
            numeroAffaire: formData.numeroAffaire,
            description: formData.description,
          },
        };

        // Notifier le parent que l'événement a été mis à jour
        if (onEventUpdated) {
          onEventUpdated(updatedEvent);
        }
      }

      onClose();
      resetForm();
    } catch (error) {
      console.error('Erreur lors de la sauvegarde:', error);
      toast.error("Erreur lors de la sauvegarde de l'affaire");
    } finally {
      setIsProcessing(false);
    }
  };

  const _handleCreateWithoutPDF = () => {
    setStep('form');
  };

  // ═══ Handlers batch mode ═══
  const handleBatchUpload = async (files) => {
    const pdfFiles = Array.from(files).filter((f) => f.type === 'application/pdf');
    if (pdfFiles.length === 0) {
      toast.warning('Aucun fichier PDF sélectionné');
      return;
    }
    if (pdfFiles.length === 1) {
      setBatchMode(false);
      await handleFileSelection(pdfFiles[0]);
      return;
    }
    // Mode batch
    setBatchMode(true);
    setIsProcessing(true);
    setBatchProgress({ current: 0, total: pdfFiles.length });
    setBatchResults([]);
    setSelectedBatchIndex(-1);

    const results = await batchParsePDFs(pdfFiles, (current, total, result) => {
      setBatchProgress({ current, total });
      setBatchResults((prev) => [...prev, result]);
    });

    setIsProcessing(false);
    logger.log('📦 Batch terminé:', results.length, 'fichiers traités');
  };

  const handleSelectBatchResult = (index) => {
    setSelectedBatchIndex(index);
    const result = batchResults[index];
    if (!result || result.error) return;

    setPdfFile(result.file);
    setDetectedDocType({
      docType: result.docType,
      docTypeLabel: result.docTypeLabel,
      confidence: result.confidence,
    });
    setExtractedText(result.text);

    const info = result.info;
    const dateValue = info.dateLocation || info.dateDevis || info.dateFacture || null;
    setFormData((prev) => ({
      ...prev,
      numeroAffaire: info.numeroAffaire || prev.numeroAffaire,
      // [FIX prod 2026-07-13] Idem handleFileSelection : preserver le choix
      // manuel du type dans le mode batch (le user choisit le type UNE fois
      // pour tout le lot, il ne doit pas se faire ecraser a chaque selection
      // d'un item du batch).
      type: typeUserSet ? prev.type : info.type || prev.type,
      client: info.client || prev.client,
      interlocuteur: info.interlocuteur || prev.interlocuteur,
      tel: info.tel || prev.tel,
      fax: info.fax || prev.fax,
      dateDebut: dateValue || prev.dateDebut,
      devis: info.devis || prev.devis,
      adresseLivraison: prev.livraisonIdentiqueClient
        ? info.adresseLivraison || prev.adresseLivraison
        : prev.adresseLivraison,
      adresseClient: info.adresseLivraison || prev.adresseClient,
      titre: prev.titre || info.nomAffaire || '',
      description: prev.description || `${info.client || ''} - ${info.nomAffaire || ''}`,
    }));

    // Preview URL
    if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    setPdfPreviewUrl(URL.createObjectURL(result.file));
    setStep('form');
  };

  const getConfidenceColor = (confidence) => {
    if (confidence >= 70) return STATUS_COLORS.success;
    if (confidence >= 40) return STATUS_COLORS.warning;
    return STATUS_COLORS.danger;
  };

  const getConfidenceLabel = (confidence) => {
    if (confidence >= 70) return 'Élevée';
    if (confidence >= 40) return 'Moyenne';
    return 'Faible';
  };

  const resetForm = () => {
    setStep('choice');
    setPdfFile(null);
    setFormData({
      numeroAffaire: '',
      type: 'Prestation',
      client: '',
      interlocuteur: '',
      tel: '',
      fax: '',
      dateDebut: '',
      devis: '',
      adresseLivraison: '',
      adresseClient: '',
      livraisonIdentiqueClient: true,
      titre: '',
      description: '',
    });
    setExistingAffaires([]);
    setReplaceConfirm(null);
    setDetectedDocType(null);
    setExtractedText('');
    setBatchMode(false);
    setBatchResults([]);
    setBatchProgress({ current: 0, total: 0 });
    setSelectedBatchIndex(-1);
    // [FIX prod 2026-07-13] Reinitialiser le verrou de type manuel lors du
    // reset complet (fermeture du modal).
    setTypeUserSet(false);
    if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    setPdfPreviewUrl(null);
    setShowPreview(false);
  };

  if (!isOpen) return null;

  return (
    <ModalLayout
      open={isOpen}
      onClose={onClose}
      title={
        (step === 'choice' && 'Import BL') ||
        (step === 'upload' && 'Import BL - Sélection du fichier') ||
        (step === 'upload-additional' && 'Ajouter un BL supplémentaire') ||
        (step === 'form' && `Import BL - ${formData.numeroAffaire || 'Informations'}`) ||
        (step === 'edit-event' && "Modifier l'événement") ||
        'Import BL'
      }
      size="xl"
      className="affaire-modal-content"
    >
      <div className="affaire-modal-body">
        {/* Étape 1: Choix de l'action */}
        {step === 'choice' && (
          <div className="choice-step">
            {workflow === 'new' && (
              <>
                <Button variant="ghost" className="choice-button" onClick={() => setStep('upload')}>
                  📄 Importer un BL pour cet événement
                </Button>
              </>
            )}

            {workflow === 'import-or-create' && (
              <>
                <Button variant="ghost" className="choice-button" onClick={() => setStep('form')}>
                  ✏️ Modifier les informations
                </Button>
                <Button variant="ghost" className="choice-button" onClick={() => setStep('upload')}>
                  📄 {existingAffaires.length > 0 ? 'Remplacer le BL' : 'Importer un BL'}
                </Button>
                <Button
                  variant="ghost"
                  className="choice-button"
                  onClick={() => setStep('upload-additional')}
                >
                  📎 Ajouter un BL supplémentaire
                </Button>
              </>
            )}

            {workflow === 'update' && (
              <Button variant="ghost" className="choice-button" onClick={() => setStep('upload')}>
                📄 Importer/Remplacer le BL
              </Button>
            )}
          </div>
        )}

        {/* Étape 2: Upload du PDF (simple ou batch) */}
        {step === 'upload' && !isProcessing && !batchMode && (
          <div
            ref={dropZoneRef}
            className={`drop-zone ${isDragging ? 'dragging' : ''}`}
            onDragEnter={handleDragEnter}
            onDragLeave={handleDragLeave}
            onDragOver={handleDragOver}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragging(false);
              const files = e.dataTransfer.files;
              if (files.length > 1) {
                handleBatchUpload(files);
              } else if (files.length === 1) {
                handleFileSelection(files[0]);
              }
            }}
          >
            <div className="drop-zone-content">
              <div className="drop-zone-icon">📁</div>
              <p className="drop-zone-text">Glissez-déposez un ou plusieurs PDF ici</p>
              <p className="drop-zone-or">ou</p>
              <div
                className="u-flex u-dyn-gap"
                style={{ '--u-gap': '10px', justifyContent: 'center' }}
              >
                <Button
                  variant="ghost"
                  className="browse-button"
                  onClick={() => fileInputRef.current?.click()}
                >
                  Parcourir
                </Button>
                <Button
                  variant="ghost"
                  className="browse-button batch-browse"
                  onClick={() => {
                    fileInputRef.current.multiple = true;
                    fileInputRef.current?.click();
                  }}
                >
                  📦 Lot de PDFs
                </Button>
              </div>
              <Input
                ref={fileInputRef}
                type="file"
                accept=".pdf"
                className="u-hidden"
                onChange={(e) => {
                  const files = e.target.files;
                  if (files.length > 1) {
                    handleBatchUpload(files);
                  } else if (files.length === 1) {
                    handleFileSelection(files[0]);
                  }
                  fileInputRef.current.multiple = false;
                }}
              />
            </div>
          </div>
        )}

        {/* Résultats batch */}
        {step === 'upload' && !isProcessing && batchMode && batchResults.length > 0 && (
          <div className="batch-results-panel">
            <div className="batch-results-header">
              <h3>📦 {batchResults.length} documents analysés</h3>
              <Button
                variant="secondary"
                onClick={() => {
                  setBatchMode(false);
                  setBatchResults([]);
                }}
              >
                ← Retour
              </Button>
            </div>
            <div className="batch-results-list">
              {batchResults.map((result, idx) => (
                <div
                  key={idx}
                  className={`batch-result-item ${selectedBatchIndex === idx ? 'selected' : ''} ${result.error ? 'error' : ''}`}
                  onClick={() => !result.error && handleSelectBatchResult(idx)}
                >
                  <div className="batch-result-file">
                    <span className="batch-result-icon">{result.error ? '❌' : '📄'}</span>
                    <span className="batch-result-name">{result.file.name}</span>
                  </div>
                  {result.error ? (
                    <span className="batch-result-error">{result.error}</span>
                  ) : (
                    <div className="batch-result-meta">
                      <span
                        className={[
                          'doc-type-badge',
                          'u-dyn-background u-dyn-border',
                          getConfidenceColor(result.confidence) ? 'u-dyn-color' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        style={{
                          '--u-background': getConfidenceColor(result.confidence) + '20',
                          '--u-color': getConfidenceColor(result.confidence),
                          '--u-border': `1px solid ${getConfidenceColor(result.confidence)}40`,
                        }}
                      >
                        {result.docTypeLabel}
                      </span>
                      <span className="batch-result-fields">
                        {result.info.fieldsFound}/{result.info.fieldsTotal} champs
                      </span>
                      {result.info.numeroAffaire && (
                        <span className="batch-result-affaire">{result.info.numeroAffaire}</span>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {isProcessing && (
          <div className="processing-indicator">
            <Spinner size="lg" />
            {batchMode ? (
              <div>
                <p>
                  Analyse des PDFs... {batchProgress.current}/{batchProgress.total}
                </p>
                <ProgressBar value={batchProgress.current} max={batchProgress.total || 1} />
              </div>
            ) : (
              <p>Analyse du PDF en cours...</p>
            )}
          </div>
        )}

        {/* Confirmation de remplacement */}
        {replaceConfirm && (
          <div className="replace-confirm">
            <p className="warning-text">
              ⚠️ Le BL <strong>{replaceConfirm.numeroAffaire}</strong> existe déjà pour cet
              événement
            </p>
            <p className="u-mb-4 u-text-secondary">Que souhaitez-vous faire ?</p>
            <div className="button-group">
              <Button variant="ghost" onClick={handleCancelReplace}>
                Annuler
              </Button>
              <Button variant="success" onClick={() => handleConfirmReplace('add')}>
                ➕ Ajouter comme nouvelle affaire
              </Button>
              <Button variant="primary" onClick={() => handleConfirmReplace('replace')}>
                🔄 Remplacer les données existantes
              </Button>
            </div>
            <p className="u-font-xs u-text-muted u-mt-3">
              <strong>Ajouter :</strong> Crée une nouvelle affaire avec ce BL, liée à cet événement
              <br />
              <strong>Remplacer :</strong> Met à jour les données de l'affaire existante avec ce BL
            </p>
          </div>
        )}

        {/* Étape 3: Formulaire */}
        {step === 'form' && !isProcessing && (
          <div className="form-step">
            {/* Informations de l'événement Google */}
            {event && (
              <div
                className="event-info u-dyn-background u-dyn-padding u-dyn-border"
                style={{
                  '--u-background': 'var(--theme-info-bg)',
                  '--u-padding': '12px',
                  borderRadius: '6px',
                  marginBottom: '20px',
                  fontSize: '14px',
                  '--u-border': '1px solid var(--theme-info-border)',
                }}
              >
                <div
                  className="u-font-bold u-mb-2 u-dyn-color"
                  style={{ '--u-color': 'var(--theme-info-text)' }}
                >
                  📅 Événement Google Calendar
                </div>
                <div
                  className="u-dyn-gap"
                  style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', '--u-gap': '8px' }}
                >
                  <div>
                    <strong>Début :</strong> {getDateString(event.start) || 'Non défini'}
                  </div>
                  <div>
                    <strong>Fin :</strong> {getDateString(event.end) || 'Non défini'}
                  </div>
                </div>
                {event.location && (
                  <div className="u-mt-2">
                    <strong>Lieu :</strong> {event.location}
                  </div>
                )}
              </div>
            )}

            {/* Badge type de document détecté */}
            {detectedDocType && (
              <div className="detected-doc-banner">
                <div className="doc-type-info">
                  <span
                    className={[
                      'doc-type-badge',
                      'u-dyn-background u-dyn-border',
                      getConfidenceColor(detectedDocType.confidence) ? 'u-dyn-color' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    style={{
                      '--u-background': getConfidenceColor(detectedDocType.confidence) + '20',
                      '--u-color': getConfidenceColor(detectedDocType.confidence),
                      '--u-border': `1px solid ${getConfidenceColor(detectedDocType.confidence)}40`,
                    }}
                  >
                    {detectedDocType.docTypeLabel}
                  </span>
                  <span className="doc-confidence">
                    Confiance :{' '}
                    <strong
                      className={
                        getConfidenceColor(detectedDocType.confidence) ? 'u-dyn-color' : undefined
                      }
                      style={{ '--u-color': getConfidenceColor(detectedDocType.confidence) }}
                    >
                      {detectedDocType.confidence}%
                    </strong>
                    <span className="confidence-label">
                      {' '}
                      ({getConfidenceLabel(detectedDocType.confidence)})
                    </span>
                  </span>
                </div>
              </div>
            )}

            {pdfFile && (
              <div className="pdf-indicator u-flex-between">
                <span>✅ PDF analysé: {pdfFile.name}</span>
                <div className="u-flex u-gap-2">
                  <Button
                    variant="ghost"
                    className="btn-view-pdf"
                    onClick={() => setShowPreview(!showPreview)}
                  >
                    {showPreview ? '🔽 Masquer' : '👁️ Aperçu'}
                  </Button>
                  <Button
                    variant="ghost"
                    className="btn-view-pdf"
                    onClick={() => {
                      if (pdfPreviewUrl) {
                        window.open(pdfPreviewUrl, '_blank');
                      } else {
                        const reader = new FileReader();
                        reader.onload = (e) => {
                          const blob = new Blob([e.target.result], { type: 'application/pdf' });
                          window.open(URL.createObjectURL(blob), '_blank');
                        };
                        reader.readAsArrayBuffer(pdfFile);
                      }
                    }}
                  >
                    🔗 Ouvrir
                  </Button>
                </div>
              </div>
            )}

            {/* Aperçu PDF inline */}
            {showPreview && pdfPreviewUrl && (
              <div className="pdf-preview-container">
                <iframe src={pdfPreviewUrl} title="Aperçu PDF" className="pdf-preview-iframe" />
              </div>
            )}

            {/* Afficher le BL existant */}
            {!pdfFile && existingAffaires.length > 0 && existingAffaires[0].pdfData && (
              <div className="pdf-indicator u-flex-between">
                <span>📄 BL principal: {existingAffaires[0].pdfFileName}</span>
                <Button
                  variant="ghost"
                  className="btn-view-pdf"
                  onClick={() => {
                    const pdfData = existingAffaires[0].pdfData;
                    const byteCharacters = atob(pdfData.split(',')[1]);
                    const byteNumbers = new Array(byteCharacters.length);
                    for (let i = 0; i < byteCharacters.length; i++) {
                      byteNumbers[i] = byteCharacters.charCodeAt(i);
                    }
                    const byteArray = new Uint8Array(byteNumbers);
                    const blob = new Blob([byteArray], { type: 'application/pdf' });
                    const url = URL.createObjectURL(blob);
                    window.open(url, '_blank');
                  }}
                >
                  👁️ Voir le PDF
                </Button>
              </div>
            )}

            {/* Afficher les BL additionnels */}
            {additionalBLs.length > 0 && (
              <div className="additional-bls-list">
                <h4>BL additionnels ({additionalBLs.length})</h4>
                {additionalBLs.map((bl, index) => (
                  <div key={index} className="pdf-indicator u-flex-between u-mt-2">
                    <span>📎 {bl.fileName}</span>
                    <div className="u-flex u-gap-2">
                      <Button
                        variant="ghost"
                        className="btn-view-pdf"
                        onClick={() => {
                          const byteCharacters = atob(bl.data.split(',')[1]);
                          const byteNumbers = new Array(byteCharacters.length);
                          for (let i = 0; i < byteCharacters.length; i++) {
                            byteNumbers[i] = byteCharacters.charCodeAt(i);
                          }
                          const byteArray = new Uint8Array(byteNumbers);
                          const blob = new Blob([byteArray], { type: 'application/pdf' });
                          const url = URL.createObjectURL(blob);
                          window.open(url, '_blank');
                        }}
                      >
                        👁️ Voir
                      </Button>
                      <Button
                        variant="ghost"
                        className="btn-delete-pdf"
                        onClick={() => {
                          setAdditionalBLs((prev) => prev.filter((_, i) => i !== index));
                        }}
                      >
                        🗑️
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <FormField className="form-group" label="Numéro d'affaire" required>
              <Input
                type="text"
                value={formData.numeroAffaire}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, numeroAffaire: e.target.value }))
                }
                placeholder="AF32742"
              />
            </FormField>

            <FormField className="form-group" label="Type" required>
              <Select
                value={formData.type}
                onChange={(e) => {
                  setTypeUserSet(true);
                  setFormData((prev) => ({ ...prev, type: e.target.value }));
                }}
              >
                <option value="Prestation">Prestation</option>
                <option value="Location">Location</option>
                <option value="Installation">Installation</option>
              </Select>
            </FormField>

            <FormField className="form-group" label="Client">
              <Input
                type="text"
                value={formData.client}
                onChange={(e) => setFormData((prev) => ({ ...prev, client: e.target.value }))}
                placeholder="VILLE DU CHAMBON FEUGEROLLES"
              />
            </FormField>

            <FormField className="form-group" label="Interlocuteur">
              <Input
                type="text"
                value={formData.interlocuteur}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, interlocuteur: e.target.value }))
                }
                placeholder="Monsieur Guillaume RIBOUAT"
              />
            </FormField>

            <div className="form-row">
              <FormField className="form-group" label="Téléphone">
                <PhoneInput
                  value={formData.tel}
                  onChange={(val) => setFormData((prev) => ({ ...prev, tel: val }))}
                />
              </FormField>

              <FormField className="form-group" label="Fax">
                <PhoneInput
                  value={formData.fax}
                  onChange={(val) => setFormData((prev) => ({ ...prev, fax: val }))}
                  placeholder="01 23 45 67 89"
                />
              </FormField>
            </div>

            <div className="form-row">
              <FormField className="form-group" label="Date de l'affaire" required>
                <DateField
                  value={formData.dateDebut}
                  onChange={(value) => setFormData((prev) => ({ ...prev, dateDebut: value }))}
                />
                <small
                  className="u-font-xs u-dyn-color"
                  style={{ '--u-color': 'var(--theme-text-gray)' }}
                >
                  Date de la prestation (doit être dans la période de l'événement)
                </small>
              </FormField>

              <FormField className="form-group" label="Devis">
                <Input
                  type="text"
                  value={formData.devis}
                  onChange={(e) => setFormData((prev) => ({ ...prev, devis: e.target.value }))}
                  placeholder="1001 du 20/01/2026"
                />
              </FormField>
            </div>

            <FormField className="form-group" label="Lieu de livraison">
              {formData.adresseClient ? (
                <div className="aim-lieu-livraison">
                  <label className="aim-meme-client">
                    <input
                      type="checkbox"
                      checked={formData.livraisonIdentiqueClient}
                      onChange={(event) => {
                        const identique = event.target.checked;
                        setFormData((prev) => ({
                          ...prev,
                          livraisonIdentiqueClient: identique,
                          adresseLivraison: identique
                            ? prev.adresseClient || prev.adresseLivraison
                            : '',
                        }));
                      }}
                    />
                    <span>Le lieu de livraison est le même que celui du client</span>
                  </label>
                  <p className="aim-aide">
                    {formData.livraisonIdentiqueClient
                      ? "L'adresse du client lue sur le BL est reprise comme lieu de livraison."
                      : "Indiquez le lieu où la marchandise doit être livrée. L'adresse du client n'est pas reprise."}
                  </p>
                </div>
              ) : (
                <p className="aim-aide">Indiquez le lieu où la marchandise doit être livrée.</p>
              )}
              <AddressAutocomplete
                as="textarea"
                value={formData.adresseLivraison}
                onChange={(val) => setFormData((prev) => ({ ...prev, adresseLivraison: val }))}
                placeholder="Adresse du lieu de livraison"
                rows={3}
                disabled={Boolean(formData.adresseClient) && formData.livraisonIdentiqueClient}
              />
            </FormField>

            <FormField className="form-group" label="Titre de l'événement">
              <Input
                type="text"
                value={formData.titre}
                onChange={(e) => setFormData((prev) => ({ ...prev, titre: e.target.value }))}
                placeholder="Titre qui apparaîtra dans le calendrier"
              />
            </FormField>

            <FormField className="form-group" label="Description">
              <Textarea
                value={formData.description}
                onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))}
                placeholder="Notes ou informations complémentaires"
                rows="3"
              />
            </FormField>

            <div className="form-actions">
              <Button variant="primary" onClick={handleSubmit}>
                Valider l'import
              </Button>
            </div>
          </div>
        )}

        {/* Étape 4: Upload BL additionnel */}
        {step === 'upload-additional' && !isProcessing && (
          <div className="upload-additional-step">
            <p className="u-text-secondary" style={{ marginBottom: '20px' }}>
              Ajoutez des BL supplémentaires sans analyse automatique
            </p>
            <div className="drop-zone" onClick={() => additionalFileInputRef.current?.click()}>
              <div className="drop-zone-content">
                <div className="drop-zone-icon">📎</div>
                <p className="drop-zone-text">Cliquez pour sélectionner un PDF</p>
              </div>
              <Input
                ref={additionalFileInputRef}
                type="file"
                accept=".pdf"
                multiple
                className="u-hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files);
                  files.forEach((file) => handleAdditionalBLUpload(file));
                }}
              />
            </div>
          </div>
        )}
      </div>
    </ModalLayout>
  );
};

export default React.memo(AffaireImportModal);
